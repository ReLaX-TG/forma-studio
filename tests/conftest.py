import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app import create_app  # noqa: E402
from app import db as dbmod  # noqa: E402


@pytest.fixture()
def app(tmp_path):
    """Each test gets its own temporary SQLite database."""
    # Most order tests exercise the full contact form; tests of the public test
    # checkout use the test_app fixture below.
    application = create_app({"TESTING": True, "DATABASE": str(tmp_path / "test.sqlite3"), "CHECKOUT_MODE": "form"})
    yield application


@pytest.fixture()
def test_app(tmp_path):
    """The public demo defaults: test checkout, noindex."""
    application = create_app({"TESTING": True, "DATABASE": str(tmp_path / "public.sqlite3"),
                              "CHECKOUT_MODE": "test", "NOINDEX": True})
    yield application


@pytest.fixture()
def client(app):
    return app.test_client()


@pytest.fixture()
def conn(app):
    c = dbmod.connect(app.config["DATABASE"])
    yield c
    c.close()


def item(size="two-seat", fabric="linen", color="sand", legs="light-oak", quantity=1, **extra):
    return {"product": "forma-one",
            "options": {"size": size, "fabric": fabric, "color": color, "legs": legs},
            "quantity": quantity, **extra}


CUSTOMER = {
    "name": "Test Person",
    "email": "test.person@example.com",
    "phone": "+48 123 456 789",
    "city": "Testville",
    "street": "Example Street 1",
    "apartment": "",
    "comment": "",
}


def order_payload(token="tok_0123456789abcdef", items=None, customer=None, expected_total=None):
    items = items if items is not None else [item()]
    return {
        "requestToken": token,
        "items": items,
        "customer": dict(customer or CUSTOMER),
        "expectedTotal": expected_total,
    }
