"""JSON over HTTP to the Woodshed app.

Blocking (urllib.request, standard library only); the tools call it through
``anyio.to_thread``. The app has no API keys (spec 4.6): what limits this service is its tool
list, so the client only needs GET and POST.
"""

from __future__ import annotations

import json
import logging
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Mapping
from typing import Any

from . import __version__

log = logging.getLogger(__name__)

USER_AGENT = f"woodshed-mcp/{__version__}"
MAX_BODY = 5_000_000  # bytes; the coach summary of a large library is well under this


class WoodshedError(Exception):
    """A request the app refused (``status`` is its HTTP status) or that never got an answer (``status`` None).
    ``message`` is the app's own ``{error}`` text when it sent one."""

    def __init__(self, message: str, status: int | None = None) -> None:
        super().__init__(message)
        self.message = message
        self.status = status


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """The app never redirects an API call; following one would send the request somewhere else."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):  # type: ignore[no-untyped-def]
        return None


class WoodshedClient:
    """GET and POST JSON to the app at ``base_url`` (``http://127.0.0.1:8484``)."""

    def __init__(self, base_url: str, timeout: float = 15) -> None:
        parts = urllib.parse.urlsplit(base_url)
        if parts.scheme not in ("http", "https") or not parts.netloc:
            raise ValueError(f"WOODSHED_URL must be an http:// or https:// URL (got {base_url!r})")
        self.base_url = base_url.rstrip("/")
        self.timeout = timeout
        self._opener = urllib.request.build_opener(_NoRedirect)

    def get(self, path: str, params: Mapping[str, Any] | None = None) -> Any:
        query = {k: v for k, v in (params or {}).items() if v is not None}
        return self._request("GET", path + (f"?{urllib.parse.urlencode(query)}" if query else ""))

    def post(self, path: str, body: Any) -> Any:
        return self._request("POST", path, json.dumps(body).encode("utf-8"))

    def _request(self, method: str, path: str, data: bytes | None = None) -> Any:
        if not path.startswith("/"):
            raise ValueError(f"path must start with '/' (got {path!r})")
        headers = {"Accept": "application/json", "User-Agent": USER_AGENT}
        if data is not None:
            headers["Content-Type"] = "application/json"
        req = urllib.request.Request(self.base_url + path, data=data, headers=headers, method=method)
        try:
            with self._opener.open(req, timeout=self.timeout) as resp:
                raw = resp.read(MAX_BODY + 1)
        except urllib.error.HTTPError as exc:
            log.warning("Woodshed %s %s -> HTTP %s", method, path.split("?")[0], exc.code)
            raise WoodshedError(_error_text(exc), exc.code) from None
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            log.warning("Woodshed %s %s failed: %s", method, path.split("?")[0], type(exc).__name__)
            raise WoodshedError("Woodshed isn't answering right now. Try again in a minute.") from None
        if len(raw) > MAX_BODY:
            raise WoodshedError("Woodshed sent more than this service accepts.")
        try:
            return json.loads(raw) if raw else None
        except ValueError:
            raise WoodshedError("Woodshed sent something that isn't JSON.") from None


def _error_text(exc: urllib.error.HTTPError) -> str:
    """The app's ``{"error": ...}`` text, or a generic line with the status."""
    try:
        body = json.loads(exc.read(10_000).decode("utf-8", errors="replace"))
    except (ValueError, OSError):
        body = None
    if isinstance(body, dict) and isinstance(body.get("error"), str) and body["error"].strip():
        return body["error"].strip()[:500]
    return f"HTTP {exc.code}"
