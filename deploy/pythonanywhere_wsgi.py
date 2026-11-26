# PythonAnywhere WSGI file for Forma Studio.
# Copy this text into the file linked on the "Web" tab ("WSGI configuration file")
# and replace YOURUSERNAME with your PythonAnywhere username (3 places).
import os
import sys

PROJECT = "/home/YOURUSERNAME/forma-studio"        # the unpacked deployment package
DATA = "/home/YOURUSERNAME/forma-data"             # outside the package: survives updates

os.makedirs(DATA, exist_ok=True)
os.environ["FORMA_DATABASE"] = f"{DATA}/forma.sqlite3"
os.environ["FORMA_CHECKOUT"] = "test"   # public test checkout, fictional buyer only
os.environ["FORMA_NOINDEX"] = "1"       # ask search engines not to index the test site
os.environ.pop("FORMA_DEV_TOOLS", None)  # never on a public server

if PROJECT not in sys.path:
    sys.path.insert(0, PROJECT)

from wsgi import application  # noqa: E402,F401
