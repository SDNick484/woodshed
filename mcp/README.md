# woodshed-mcp

Woodshed's MCP service: Claude reads the practice record (songs, recent sessions, the latest lesson) and, at write
level `log`, logs a session. It reads the Woodshed app over HTTP and has no tool that edits or deletes anything.
Setting it up, the tools and the settings are in [`docs/mcp-setup.md`](../docs/mcp-setup.md).

Not published: the installer (`deploy/setup-woodshed.sh`) builds it into `/opt/woodshed-mcp/venv` from this
directory.

## Layout

- `src/woodshed_mcp/server.py`: the tools, `write_level`, `woodshed_url`, `today_in` and `build_server`.
- `src/woodshed_mcp/client.py`: `WoodshedClient`, JSON over HTTP to the app.
- `src/woodshed_mcp/http.py`: the Streamable HTTP entry point (`python -m woodshed_mcp.http`).
- `src/woodshed_mcp/{remote,tools,lookup,logsafe}.py`, their tests in `tests/` (`test_remote.py`,
  `test_authorization.py`, `test_tool_annotations.py`, `test_lookup.py`, `test_logsafe.py`) and
  `deploy/alpine/commit.sh`: copies from
  [mcp-server-shared](https://github.com/SDNick484/mcp-server-shared), at the commit `shared.lock` pins.
  **Never edit them here.** Change them in mcp-server-shared, then `python scripts/sync_shared.py --update`.

## Development

```sh
cd mcp
python3 -m venv .venv
.venv/bin/pip install -e '.[dev]'
.venv/bin/python -m pytest
.venv/bin/python -m ruff check . && .venv/bin/python -m ruff format --check .
.venv/bin/python scripts/sync_shared.py --check    # the shared copies match shared.lock
```

CI runs the same on Python 3.11 and 3.12.
