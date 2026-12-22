"""The woodshed-mcp service end to end: a real uvicorn server running build_http_app, Access assertions
signed with a throwaway key (an injected verifier, as the shared tests do), and a fake Woodshed app on
another loopback port that records what reaches it. Nothing here needs Cloudflare."""

from __future__ import annotations

import json
import logging
import socket
import threading
import time
from collections.abc import Iterator
from contextlib import asynccontextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

import anyio
import httpx2
import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from mcp import Client
from mcp.client.streamable_http import streamable_http_client

from woodshed_mcp import http, remote

TEAM = "example.cloudflareaccess.com"
AUD = "aud-tag-woodshed"
KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)
TOKEN_ID = "token-1.access"


def assertion(**overrides: object) -> str:
    now = int(time.time())
    claims = {"iss": f"https://{TEAM}", "aud": [AUD], "iat": now, "exp": now + 300, "email": "user@example.com"}
    claims.update(overrides)
    return jwt.encode({k: v for k, v in claims.items() if v is not None}, KEY, algorithm="RS256")


def service_token(name: str = TOKEN_ID) -> str:
    return assertion(email=None, common_name=name)


async def public_key(_token: str) -> object:
    return KEY.public_key()


# --- a fake Woodshed -----------------------------------------------------------------------
class FakeApp(BaseHTTPRequestHandler):
    seen: list[tuple[str, str, Any]] = []
    healthy = True

    def log_message(self, *args: object) -> None:
        pass

    def _json(self, status: int, body: Any) -> None:
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self) -> None:  # noqa: N802 - http.server's naming
        self.seen.append(("GET", self.path, None))
        if self.path == "/healthz":
            self._json(200 if self.healthy else 503, {"ok": self.healthy})
        elif self.path.startswith("/api/songs"):
            self._json(200, [{"id": 1, "title": "Zombie", "artist": "Band A", "status": "learning", "body": ""}])
        else:
            self._json(404, {"error": "Not found"})

    def do_POST(self) -> None:  # noqa: N802
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        self.seen.append(("POST", self.path, body))
        self._json(201, {"id": 1, **body})


@pytest.fixture
def woodshed() -> Iterator[str]:
    FakeApp.seen, FakeApp.healthy = [], True
    httpd = ThreadingHTTPServer(("127.0.0.1", 0), FakeApp)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    try:
        yield f"http://127.0.0.1:{httpd.server_address[1]}"
    finally:
        httpd.shutdown()
        httpd.server_close()


def settings(woodshed: str, **extra: str) -> dict[str, str]:
    return {
        "WOODSHED_URL": woodshed,
        "WOODSHED_MCP_WRITES": "log",
        "MCP_PUBLIC_HOSTS": "mcp.example.com",
        "CF_ACCESS_TEAM_DOMAIN": TEAM,
        "CF_ACCESS_AUD": AUD,
        **extra,
    }


@asynccontextmanager
async def running(env: dict[str, str]):
    import uvicorn

    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
    policy = remote.http_config(_no_flags(), env).access
    assert policy is not None
    app = http.build_http_app(env, remote.AccessVerifier(policy, public_key))
    server = uvicorn.Server(uvicorn.Config(app, log_level="warning", lifespan="on"))
    async with anyio.create_task_group() as tg:
        tg.start_soon(server.serve, [sock])
        while not server.started:
            await anyio.sleep(0.01)
        yield f"http://127.0.0.1:{port}"
        server.should_exit = True


def _no_flags() -> Any:
    import argparse

    parser = argparse.ArgumentParser()
    remote.add_http_arguments(parser, default_port=http.DEFAULT_PORT, default_path=http.DEFAULT_PATH)
    return parser.parse_args([])


def client(base: str, token: str | None) -> Client:
    headers = {remote.ACCESS_HEADER: token} if token else {}
    url = f"{base}{http.DEFAULT_PATH}"
    return Client(streamable_http_client(url, http_client=httpx2.AsyncClient(headers=headers)))


INITIALIZE = {
    "jsonrpc": "2.0",
    "id": 1,
    "method": "initialize",
    "params": {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "curl", "version": "1"}},
}


# --- the tests ----------------------------------------------------------------------------------
def test_defaults():
    assert (http.DEFAULT_PORT, http.DEFAULT_PATH) == (8485, "/woodshed/mcp")


@pytest.mark.anyio
async def test_a_request_without_an_assertion_is_403(woodshed):
    async with running(settings(woodshed)) as base, httpx2.AsyncClient() as h:
        r = await h.post(
            f"{base}{http.DEFAULT_PATH}",
            json=INITIALIZE,
            headers={"accept": "application/json, text/event-stream"},
        )
    assert r.status_code == 403
    assert r.json() == {"error": "forbidden"}
    assert FakeApp.seen == []


@pytest.mark.anyio
async def test_a_person_logs_practice_at_level_log(woodshed):
    async with running(settings(woodshed)) as base, client(base, assertion()) as c:
        result = await c.call_tool("log_practice", {"minutes": 20, "song": "zombie", "date": "2026-06-01"})
    assert not result.is_error, result.content[0].text
    posts = [body for method, _, body in FakeApp.seen if method == "POST"]
    assert posts == [
        {"date": "2026-06-01", "minutes": 20, "song_id": 1, "notes": "", "source": "mcp", "changes": [], "tempos": []}
    ]


@pytest.mark.anyio
async def test_level_none_has_no_log_practice(woodshed):
    async with running(settings(woodshed, WOODSHED_MCP_WRITES="none")) as base, client(base, assertion()) as c:
        names = {t.name for t in (await c.list_tools()).tools}
        result = await c.call_tool("log_practice", {"minutes": 20})
    assert names == {"get_songs", "get_recent_practice", "get_latest_lesson"}
    assert result.is_error
    assert [m for m, _, _ in FakeApp.seen if m == "POST"] == []


@pytest.mark.anyio
async def test_a_service_token_that_is_not_admitted_is_403(woodshed):
    env = settings(woodshed, MCP_ALLOWED_SERVICE_TOKENS="token-2.access")
    async with running(env) as base, httpx2.AsyncClient() as h:
        r = await h.post(
            f"{base}{http.DEFAULT_PATH}",
            json=INITIALIZE,
            headers={remote.ACCESS_HEADER: service_token(), "accept": "application/json, text/event-stream"},
        )
    assert r.status_code == 403
    assert FakeApp.seen == []


@pytest.mark.anyio
async def test_an_admitted_token_with_default_tiers_reads_but_cannot_log(woodshed):
    env = settings(woodshed, MCP_ALLOWED_SERVICE_TOKENS=TOKEN_ID)
    async with running(env) as base, client(base, service_token()) as c:
        songs = await c.call_tool("get_songs", {})
        logged = await c.call_tool("log_practice", {"minutes": 20})
    assert not songs.is_error
    assert json.loads(songs.content[0].text)["songs"][0]["title"] == "Zombie"
    assert "body" not in json.loads(songs.content[0].text)["songs"][0]
    assert logged.is_error
    assert "automated callers may only use: read, power-off" in logged.content[0].text
    assert [m for m, _, _ in FakeApp.seen if m == "POST"] == []


@pytest.mark.anyio
async def test_an_admitted_token_with_everyday_can_log(woodshed):
    env = settings(woodshed, MCP_ALLOWED_SERVICE_TOKENS=TOKEN_ID, MCP_AUTOMATION_TIERS="read,everyday")
    async with running(env) as base, client(base, service_token()) as c:
        logged = await c.call_tool("log_practice", {"minutes": 20, "date": "2026-06-01"})
    assert not logged.is_error, logged.content[0].text
    assert [body["source"] for m, _, body in FakeApp.seen if m == "POST"] == ["mcp"]


@pytest.mark.anyio
async def test_healthz_follows_the_apps_health(woodshed, monkeypatch):
    monkeypatch.setattr(remote, "HEALTH_CHECK_INTERVAL", 0)  # ask on every request, not every few seconds
    async with running(settings(woodshed)) as base, httpx2.AsyncClient() as h:
        for path in ("/healthz", f"{http.DEFAULT_PATH}/healthz"):
            ok = await h.get(f"{base}{path}")
            assert (ok.status_code, ok.json()["status"]) == (200, "ok")
        FakeApp.healthy = False
        down = await h.get(f"{base}/healthz")
        assert (down.status_code, down.json()["status"]) == (503, "degraded")


def test_woodshed_healthy_is_false_when_nothing_answers():
    assert http.woodshed_healthy("http://127.0.0.1:9") is False  # port 9 (discard): nothing listens


# --- main ---------------------------------------------------------------------------------------
@pytest.fixture
def keep_logging(monkeypatch):
    """main() points the root logger at a redacting stderr handler; leave pytest's own in place."""
    monkeypatch.setattr(http.logsafe, "setup_logging", lambda *a, **k: None)


@pytest.mark.usefixtures("keep_logging")
def test_main_refuses_unsafe_settings(capsys, monkeypatch):
    monkeypatch.setattr(remote, "serve_http", lambda *a, **k: pytest.fail("must not serve"))
    # A public host without Access is refused by remote.http_config's check.
    assert http.main([], {"MCP_PUBLIC_HOSTS": "mcp.example.com"}) == 2
    err = capsys.readouterr().err.strip().splitlines()
    assert len(err) == 1 and err[0].startswith("woodshed-mcp: Refusing --public-host")
    assert http.main([], {"MCP_HTTP_PORT": "eighty"}) == 2
    assert "MCP_HTTP_PORT must be an integer" in capsys.readouterr().err
    assert http.main([], {"WOODSHED_URL": "file:///etc/passwd"}) == 2
    assert "WOODSHED_URL must be an http" in capsys.readouterr().err


@pytest.mark.usefixtures("keep_logging")
def test_main_refuses_to_hold_the_scanning_key(capsys, monkeypatch):
    monkeypatch.setattr(remote, "serve_http", lambda *a, **k: pytest.fail("must not serve"))
    assert http.main([], {"ANTHROPIC_API_KEY": "sk-ant-x"}) == 2
    assert "ANTHROPIC_API_KEY" in capsys.readouterr().err


@pytest.mark.usefixtures("keep_logging")
def test_main_logs_what_it_serves(caplog, monkeypatch):
    served = []
    monkeypatch.setattr(remote, "serve_http", lambda server, cfg, **k: served.append((server, cfg)))
    env = {"WOODSHED_MCP_WRITES": "log", "MCP_HTTP_PORT": "8600"}
    with caplog.at_level(logging.INFO):
        assert http.main([], env) == 0
    [(server, cfg)] = served
    assert (cfg.bind, cfg.port, cfg.path) == ("127.0.0.1", 8600, "/woodshed/mcp")
    assert "woodshed-mcp starting: /woodshed/mcp on 127.0.0.1:8600 (log)" in caplog.text
