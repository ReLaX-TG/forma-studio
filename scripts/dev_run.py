"""Run the server with local dev tooling (/dev/snapshot) enabled.
Not needed for normal use. Still binds to 127.0.0.1 with debug off."""
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
os.environ["FORMA_DEV_TOOLS"] = "1"
# Separate port, so it can run next to the normal server on 5001.
os.environ.setdefault("FORMA_PORT", "5002")

import run  # noqa: E402

run.main()
