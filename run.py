"""Start the Forma Studio demo server on 127.0.0.1 (debug off).

Port: 5001 by default, override with the FORMA_PORT environment variable.
"""
import os
import socket
import sys

from app import create_app

HOST = "127.0.0.1"


def main() -> None:
    raw_port = os.environ.get("FORMA_PORT", "5001")
    if not raw_port.isdigit() or not 1024 <= int(raw_port) <= 65535:
        sys.exit(f"FORMA_PORT must be a number 1024-65535, got {raw_port!r}")
    port = int(raw_port)
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        if s.connect_ex((HOST, port)) == 0:
            sys.exit(f"Port {port} is already in use. Choose another one, e.g.  set FORMA_PORT=5002")
    app = create_app()
    print(f"Forma Studio demo: http://{HOST}:{port}/  (Ctrl+C to stop)")
    app.run(host=HOST, port=port, debug=False)


if __name__ == "__main__":
    main()
