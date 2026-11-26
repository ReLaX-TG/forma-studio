"""API error type. Errors carry stable codes; the browser translates them."""
from __future__ import annotations


class ApiError(Exception):
    def __init__(self, status: int, code: str, details: dict | None = None):
        super().__init__(code)
        self.status = status
        self.code = code
        self.details = details or {}

    def to_dict(self) -> dict:
        return {"error": {"code": self.code, **self.details}}
