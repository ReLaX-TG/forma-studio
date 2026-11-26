"""Production entry point for a WSGI server.

  waitress-serve --host 127.0.0.1 --port 8080 wsgi:application    (Windows / Linux)
  PythonAnywhere: the web app's WSGI file imports `application` from here.

Debug is never on, /dev/... tools are off unless FORMA_DEV_TOOLS=1, and errors
are logged to stderr (the server's error log) as one line without request data.
"""
import logging
import sys

logging.basicConfig(
    stream=sys.stderr,
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
)

from app import create_app  # noqa: E402

application = create_app()
app = application
logging.getLogger("forma").info(
    "Forma Studio started: database=%s checkout=%s noindex=%s dev_tools=%s",
    application.config["DATABASE"], application.config["CHECKOUT_MODE"],
    application.config["NOINDEX"], any(r.rule.startswith("/dev/") for r in application.url_map.iter_rules()),
)
