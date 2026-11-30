"""woodshed-mcp over Streamable HTTP, behind Cloudflare Access: the service (docs/mcp-setup.md).

    python -m woodshed_mcp.http

The tools are server.py's; remote.py (from mcp-server-shared) adds the Access JWT check, the
Host check, per-tool tiers and ``/healthz``, which answers ok only while Woodshed's own
``/healthz`` does.

Settings (environment; the init script exports them from /etc/conf.d/woodshed):
``WOODSHED_URL`` (empty: ``http://127.0.0.1:<PORT>``), ``WOODSHED_TZ``, ``WOODSHED_MCP_WRITES``
(``none`` or ``log``), ``MCP_HTTP_BIND`` (127.0.0.1), ``MCP_HTTP_PORT`` (8485), ``MCP_HTTP_PATH``
(/woodshed/mcp), ``MCP_PUBLIC_HOSTS``, ``CF_ACCESS_TEAM_DOMAIN``, ``CF_ACCESS_AUD``,
``MCP_ALLOWED_EMAILS``, ``MCP_ALLOWED_SERVICE_TOKENS`` and ``MCP_AUTOMATION_TIERS``.
"""

from __future__ import annotations

import argparse
import logging
import os
import sys
import urllib.request
from collections.abc import Mapping, Sequence

import anyio.to_thread
from starlette.types import ASGIApp

from . import logsafe, remote
from .client import WoodshedClient
from .server import build_server, woodshed_url, write_level

log = logging.getLogger("woodshed_mcp")

DEFAULT_PORT = 8485
DEFAULT_PATH = "/woodshed/mcp"
# Secrets this service never needs. The init script doesn't export them; if one is here anyway, a
# process that answers the internet would be holding it, so refuse to start.
FORBIDDEN_ENV = ("ANTHROPIC_API_KEY",)


def woodshed_healthy(base_url: str) -> bool:
    """Blocking GET ``{base_url}/healthz``; True only on HTTP 200 within 2 s."""
    try:
        with urllib.request.urlopen(f"{base_url.rstrip('/')}/healthz", timeout=2) as resp:
            return bool(resp.status == 200)
    except Exception:  # noqa: BLE001 - any failure means "not healthy"
        return False


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="woodshed-mcp", description="Woodshed's MCP service over Streamable HTTP")
    remote.add_http_arguments(parser, default_port=DEFAULT_PORT, default_path=DEFAULT_PATH)
    return parser


def _health_check(base_url: str) -> remote.HealthChecker:
    async def health() -> bool:
        return await anyio.to_thread.run_sync(woodshed_healthy, base_url)

    return health


def build_http_app(env: Mapping[str, str], verifier: remote.AccessVerifier | None = None) -> ASGIApp:
    """The ASGI app for these settings (tools at their write level). Tests inject ``verifier``."""
    cfg = remote.http_config(_parser().parse_args([]), env)
    base = woodshed_url(env)
    server = build_server(write_level(env), WoodshedClient(base), env.get("WOODSHED_TZ"))
    return remote.build_app(server, cfg, verifier, health_check=_health_check(base))


def main(argv: Sequence[str] | None = None, env: Mapping[str, str] | None = None) -> int:
    """Run the service. Returns 2 with a one-line stderr message when the settings are unsafe."""
    env = dict(os.environ if env is None else env)
    args = _parser().parse_args(sys.argv[1:] if argv is None else list(argv))
    held = [name for name in FORBIDDEN_ENV if (env.get(name) or "").strip()]
    if held:
        print(
            f"woodshed-mcp: {', '.join(held)} must not be in this service's environment (it never needs it). "
            "Re-run the installer to refresh /etc/init.d/woodshed-mcp.",
            file=sys.stderr,
        )
        return 2
    try:
        cfg = remote.http_config(args, env)
        cfg.check()
        base = woodshed_url(env)
        client = WoodshedClient(base)
    except (remote.ConfigError, ValueError) as exc:
        print(f"woodshed-mcp: {exc}", file=sys.stderr)
        return 2
    logsafe.setup_logging(logging.INFO, fmt="%(asctime)s %(levelname)s %(name)s: %(message)s")
    level = write_level(env)  # after logging is set up, so an unknown level's warning is seen
    server = build_server(level, client, env.get("WOODSHED_TZ"))
    log.info("woodshed-mcp starting: %s on %s:%s (%s)", cfg.path, cfg.bind, cfg.port, level)
    remote.serve_http(server, cfg, health_check=_health_check(base))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
