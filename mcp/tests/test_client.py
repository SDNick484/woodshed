"""WoodshedClient against a tiny HTTP server on a free loopback port."""

from __future__ import annotations

import json
import threading
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from woodshed_mcp.client import WoodshedClient, WoodshedError


class Handler(BaseHTTPRequestHandler):
    seen: list[tuple[str, str, bytes]] = []

    def log_message(self, *args: object) -> None:  # keep test output quiet
        pass

    def _send(self, status: int, body: bytes, headers: dict[str, str] | None = None) -> None:
        self.send_response(status)
        for k, v in (headers or {"Content-Type": "application/json"}).items():
            self.send_header(k, v)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:  # noqa: N802 - http.server's naming
        self.seen.append(("GET", self.path, b""))
        if self.path.startswith("/api/songs"):
            self._send(200, b'[{"id": 1, "title": "Zombie"}]')
        elif self.path == "/redirect":
            self._send(302, b"", {"Location": "http://192.0.2.1/elsewhere"})
        elif self.path == "/html":
            self._send(200, b"<html></html>", {"Content-Type": "text/html"})
        else:
            self._send(404, b'{"error": "Not found"}')

    def do_POST(self) -> None:  # noqa: N802
        body = self.rfile.read(int(self.headers["Content-Length"]))
        self.seen.append(("POST", self.path, body))
        if json.loads(body).get("minutes") == 0:
            self._send(400, b'{"error": "minutes: must be a whole number from 1 to 600"}')
        else:
            self._send(201, b'{"id": 5}')


@pytest.fixture
def app() -> Iterator[str]:
    Handler.seen = []
    httpd = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=httpd.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{httpd.server_address[1]}/"
    finally:
        httpd.shutdown()
        httpd.server_close()


def test_get_with_params(app):
    client = WoodshedClient(app)
    assert client.get("/api/songs", {"status": "learning", "track": None, "style": "jangle rock"}) == [
        {"id": 1, "title": "Zombie"}
    ]
    assert Handler.seen == [("GET", "/api/songs?status=learning&style=jangle+rock", b"")]


def test_post_sends_json(app):
    assert WoodshedClient(app).post("/api/sessions", {"minutes": 10}) == {"id": 5}
    assert Handler.seen == [("POST", "/api/sessions", b'{"minutes": 10}')]


def test_the_apps_error_text_is_raised(app):
    with pytest.raises(WoodshedError) as err:
        WoodshedClient(app).post("/api/sessions", {"minutes": 0})
    assert (err.value.status, err.value.message) == (400, "minutes: must be a whole number from 1 to 600")
    with pytest.raises(WoodshedError) as err:
        WoodshedClient(app).get("/api/nothing")
    assert (err.value.status, err.value.message) == (404, "Not found")


def test_a_redirect_is_not_followed(app):
    with pytest.raises(WoodshedError) as err:
        WoodshedClient(app).get("/redirect")
    assert err.value.status == 302


def test_not_json_is_an_error(app):
    with pytest.raises(WoodshedError, match="isn't JSON"):
        WoodshedClient(app).get("/html")


def test_an_app_that_is_down_is_an_error_without_a_status():
    with pytest.raises(WoodshedError) as err:
        WoodshedClient("http://127.0.0.1:9", timeout=2).get("/api/songs")  # port 9 (discard): nothing listens
    assert err.value.status is None
    assert "isn't answering" in err.value.message


@pytest.mark.parametrize("url", ["file:///etc/passwd", "ftp://192.0.2.1/", "127.0.0.1:8484", ""])
def test_only_http_urls(url):
    with pytest.raises(ValueError, match="WOODSHED_URL"):
        WoodshedClient(url)
