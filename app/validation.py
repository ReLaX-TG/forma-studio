"""Strict request parsing and customer-field validation."""
from __future__ import annotations

import json
import re
import unicodedata

from flask import request

from .errors import ApiError

TOKEN_RE = re.compile(r"^[A-Za-z0-9_-]{16,64}$")
EMAIL_RE = re.compile(r"^[^@\s]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$")
PHONE_RE = re.compile(r"^\+?[0-9 ()\-]{7,20}$")

# field -> (required, min_len, max_len)
CUSTOMER_FIELDS = {
    "name": (True, 2, 80),
    "email": (True, 5, 120),
    "phone": (True, 7, 20),
    "city": (True, 2, 80),
    "street": (True, 3, 120),
    "apartment": (False, 0, 20),
    "comment": (False, 0, 500),
}


def _reject_constant(name: str):
    raise ValueError(f"non-finite number {name}")


def read_json() -> dict:
    """Parse the body as strict JSON: rejects NaN/Infinity, non-object bodies
    and non-JSON content types. Size is limited by MAX_CONTENT_LENGTH."""
    if request.mimetype != "application/json":
        raise ApiError(415, "unsupported_media_type")
    raw = request.get_data(cache=False)
    try:
        data = json.loads(raw.decode("utf-8"), parse_constant=_reject_constant)
    except (ValueError, UnicodeDecodeError, RecursionError):
        raise ApiError(400, "invalid_json")
    if not isinstance(data, dict):
        raise ApiError(400, "invalid_json")
    return data


def _clean_text(value: str, multiline: bool) -> str:
    out = []
    for ch in unicodedata.normalize("NFC", value):
        cat = unicodedata.category(ch)
        if ch == "\n" and multiline:
            out.append(ch)
        elif cat.startswith("C"):  # control / format / private-use characters
            out.append(" ")
        else:
            out.append(ch)
    text = "".join(out)
    if multiline:
        lines = [" ".join(line.split()) for line in text.split("\n")]
        return "\n".join(lines).strip()
    return " ".join(text.split())


def validate_customer(raw) -> dict:
    if not isinstance(raw, dict):
        raise ApiError(422, "invalid_customer")
    errors: dict[str, str] = {}
    clean: dict[str, str] = {}
    for name, (required, min_len, max_len) in CUSTOMER_FIELDS.items():
        value = raw.get(name, "")
        if value is None:
            value = ""
        if not isinstance(value, str):
            errors[name] = "invalid_type"
            continue
        if len(value) > max_len * 2:
            errors[name] = "too_long"
            continue
        value = _clean_text(value, multiline=(name == "comment"))
        if not value:
            if required:
                errors[name] = "required"
            clean[name] = ""
            continue
        if len(value) < min_len:
            errors[name] = "too_short"
        elif len(value) > max_len:
            errors[name] = "too_long"
        clean[name] = value
    if "email" not in errors and clean.get("email") and not EMAIL_RE.match(clean["email"]):
        errors["email"] = "invalid_format"
    if "phone" not in errors and clean.get("phone"):
        digits = sum(ch.isdigit() for ch in clean["phone"])
        if not PHONE_RE.match(clean["phone"]) or not 7 <= digits <= 15:
            errors["phone"] = "invalid_format"
    if errors:
        raise ApiError(422, "invalid_customer", {"fields": errors})
    return clean


def validate_token(value) -> str:
    if not isinstance(value, str) or not TOKEN_RE.match(value):
        raise ApiError(422, "invalid_request_token")
    return value
