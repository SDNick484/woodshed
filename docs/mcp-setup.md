# The Woodshed MCP service

Woodshed has a Model Context Protocol service, `woodshed-mcp` (the Python package in `mcp/`), so Claude can read
the practice record ("what should I work on today?", "how are my G to C changes coming along?") and, when you allow
it, log a session from a conversation ("I just did 25 minutes on Zombie, Spider at 64"). It follows the Stubs app's
MCP service: the same shared `remote.py` from `mcp-server-shared`, the same Cloudflare Access setup, the same kind of
write level.

What it never does:

- **Edit or delete anything.** There is no such tool. A session logged by mistake is fixed on the app's Log page.
- **Open the database.** It reads Woodshed over HTTP (`/api/...` on loopback), as the `woodshed-mcp` user, which has
  no access to `/var/lib/woodshed`.
- **Hold a secret.** The app's API has no keys (spec 4.6), and the service refuses to start if `ANTHROPIC_API_KEY`
  (the app's scanning key) is in its environment. What limits Claude is the tool list below.

## 1. Tools

| Tool | Answers | Woodshed route(s) |
|------|---------|-------------------|
| `get_songs(status?, track?, style?)` | The library: id, title, artist, status, practice tracks, styles, chords, tab link and notes (never the chart body) | `GET /api/songs?status=&track=&style=` |
| `get_recent_practice(days=14)` | Sessions in the window (today included) with songs, change counts and tempos; totals (minutes, sessions, days practised); the best change count per pair and best tempo per exercise from the whole log | `GET /api/sessions?since=`, `GET /api/coach/summary` |
| `get_latest_lesson()` | The latest lesson (date, notes, songs) and the current exercises, each with its target and best logged tempo | `GET /api/lessons/latest` |
| `log_practice(minutes, date?, song?, changes?, tempos?, notes?)` | *Write level `log` only.* Adds one session, with source `mcp`, and returns it as stored | `GET /api/songs`, `GET /api/lessons/latest`, `POST /api/sessions` |

`log_practice` takes loose input and refuses what it can't place, before anything is sent, saying what would work.
Nothing is stored when it refuses:

- `song` is an id or a title. An exact title in any case wins; otherwise one title containing the text is enough. A
  text that matches several songs is refused with the list and their ids; one that matches none is refused with the
  closest titles.
- `tempos` are `{exercise, bpm}`, with an exercise id or name, among the **current** exercises only (the latest
  lesson's). Any other exercise is refused with the current ones listed.
- `date` defaults to today in `WOODSHED_TZ`. A date that isn't a real `YYYY-MM-DD`, or is later than tomorrow, is
  refused.
- `minutes` is 1 to 600, a change `count` 0 to 300, a `bpm` 20 to 300.

Woodshed checks everything again (chord names included) and answers a bad session with a message naming the field,
which Claude passes on.

## 2. Write levels

`WOODSHED_MCP_WRITES` picks the write level:

| Level | Tools |
|-------|-------|
| `none` (default; also any unknown value, which is logged) | the three read tools |
| `log` | the three, plus `log_practice` |

Every tool also carries a tier for the shared per-caller check: the read tools are `read` and `log_practice` is
`everyday`. A person signed in through Access may use every tier. An Access service token is refused unless its
client ID is in `MCP_ALLOWED_SERVICE_TOKENS`, and then it may use only `MCP_AUTOMATION_TIERS` (default
`read,power-off`, so no logging; see 3.6).

## 3. Remote access from the Claude app

```
Claude app -> Anthropic cloud -> https://mcp.example.com/woodshed/mcp
  -> Cloudflare Access (sign-in, Managed OAuth) -> tunnel route ^/woodshed/ -> http://127.0.0.1:8485  (woodshed-mcp)
  -> checks the Access JWT again                -> http://127.0.0.1:8484/api/...  (Woodshed)
```

The installer (`deploy/setup-woodshed.sh`) sets up the `woodshed-mcp` user (its own group, no home, no shell, not in
the `woodshed` group), a venv at `/opt/woodshed-mcp/venv` with the package from `/opt/woodshed/mcp` (the `mcp`
package isn't an Alpine `py3-*` package), and `/etc/init.d/woodshed-mcp`. If apk or pip fails it prints a warning,
skips `woodshed-mcp` and installs Woodshed as usual. It starts `woodshed-mcp` and adds it to the default runlevel
only once it is configured and its port is free; a re-run reinstalls the code and restarts the service if it is
running. The log is `/var/log/woodshed-mcp.log`.

### 3.1 Settings (`/etc/conf.d/woodshed`)

The installer adds any missing key and never overwrites one you edited. The file is `chmod 600 root:root` and also
holds the app's `ANTHROPIC_API_KEY`; the init script reads it as root and exports only the settings below (and
`PORT`) to the service.

| Setting | Default | Meaning |
|---------|---------|---------|
| `WOODSHED_MCP_WRITES` | `none` | Write level (section 2). Case and surrounding spaces don't matter. |
| `WOODSHED_URL` | *(empty)* | Where `woodshed-mcp` reaches the app; empty means `http://127.0.0.1:<PORT>` (`http://127.0.0.1:8484`). |
| `WOODSHED_TZ` | *(empty)* | Time zone for "today", e.g. `America/Los_Angeles`: the default `date` of `log_practice`, the "later than tomorrow" check, and the coach summary's `today`. Empty means the system's. Restart `woodshed` too after changing it. |
| `MCP_HTTP_BIND` | `127.0.0.1` | Where `woodshed-mcp` listens. The tunnel route points here. Any other address is refused without the Access settings. |
| `MCP_HTTP_PORT` | `8485` | Port. Check it is free first (`netstat -ltn \| grep 8485`); the installer won't start `woodshed-mcp` on a port in use. |
| `MCP_HTTP_PATH` | `/woodshed/mcp` | Endpoint path. The tunnel does not strip the prefix. |
| `MCP_PUBLIC_HOSTS` | *(required)* | `mcp.example.com`. Without it, requests through the tunnel get HTTP 421. |
| `CF_ACCESS_TEAM_DOMAIN` | *(required)* | Access team domain, e.g. `example.cloudflareaccess.com`. |
| `CF_ACCESS_AUD` | *(required)* | AUD tag of the Access application for `mcp.example.com`. |
| `MCP_ALLOWED_EMAILS` | *(empty)* | Second gate: only these Access emails (comma-separated) may call tools. Set it. |
| `MCP_ALLOWED_SERVICE_TOKENS` | *(empty)* | Access service-token client IDs let in as automated callers. Empty: none is. |
| `MCP_AUTOMATION_TIERS` | *(absent)* | What an admitted service token may use. Absent means `read,power-off`; not added by the installer (3.6). |

### 3.2 Turn it on

```sh
netstat -ltn | grep 8485           # nothing: the port is free (else pick another MCP_HTTP_PORT)
vim /etc/conf.d/woodshed           # MCP_PUBLIC_HOSTS, CF_ACCESS_TEAM_DOMAIN, CF_ACCESS_AUD, MCP_ALLOWED_EMAILS
rc-service woodshed-mcp start
rc-update add woodshed-mcp default
tail -n 20 /var/log/woodshed-mcp.log   # "woodshed-mcp starting: /woodshed/mcp on 127.0.0.1:8485 (none)"
wget -qO- http://127.0.0.1:8485/healthz   # {"status": "ok", ...} while Woodshed itself is healthy
```

Or re-run the installer after editing the config: it starts the service and adds it to the runlevel.

### 3.3 Tunnel and Cloudflare Access

In the tunnel's published application routes add:

| Field | Value |
|-------|-------|
| Hostname | `mcp.example.com` |
| Path | `^/woodshed/` |
| Service | `http://127.0.0.1:8485` |
| HTTP Host header override | unset |

The Cloudflare Access application for `mcp.example.com` is the one your other MCP services use (Managed OAuth on,
path empty). If there is none yet, create a self-hosted application on `mcp.example.com` with Managed OAuth on and a
policy that lets in your email. Check that no other Access application or Bypass policy covers a path under
`/woodshed`, and copy the application's AUD tag into `CF_ACCESS_AUD`.

Check that the endpoint refuses anonymous calls (from any machine):

```sh
curl -si -X POST https://mcp.example.com/woodshed/mcp \
  -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | head -5
# expect: HTTP 401 with a www-authenticate header from Access. Any 200 is a failure.
```

Straight to the origin (no Access header) the service answers `403 {"error": "forbidden"}`:

```sh
curl -si -X POST http://127.0.0.1:8485/woodshed/mcp \
  -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' | head -1
# expect: HTTP/1.1 403 Forbidden
```

### 3.4 Connect Claude

In Claude, open **Customize > Connectors > Add custom connector**, enter `https://mcp.example.com/woodshed/mcp`,
choose **Sign in now**, and sign in through Cloudflare Access. The connector then calls as you, a person, so it may
use every tool the write level registers. For Claude Code:
`claude mcp add --transport http woodshed https://mcp.example.com/woodshed/mcp`.

Ask "What did I practise this week?" and Claude calls `get_recent_practice`.

### 3.5 Letting Claude log sessions

```sh
vim /etc/conf.d/woodshed           # WOODSHED_MCP_WRITES=log
rc-service woodshed-mcp restart
```

Then "Log 25 minutes today on Zombie, G to C 31 changes, Spider at 64" ends with `log_practice`, and the session
shows on the Log page with source `mcp`.

### 3.6 Optional: a service token

A claude.ai connector signs in as a person (3.4) and needs nothing here. Only if a client ever connects with an
Access service token instead:

```sh
vim /etc/conf.d/woodshed           # MCP_ALLOWED_SERVICE_TOKENS=<client id>.access
                                   # and, to let it log, a new line: MCP_AUTOMATION_TIERS=read,everyday
rc-service woodshed-mcp restart
```

Without `MCP_AUTOMATION_TIERS` an admitted token may read but `log_practice` answers "This tool needs a person".

### 3.7 Rollback

| Goal | Action |
|------|--------|
| Stop remote access now | `rc-service woodshed-mcp stop` and `rc-update del woodshed-mcp`. The app is unaffected. |
| Remove public exposure | Delete the `^/woodshed/` tunnel route and the connector in Claude. |
| Stop logging, keep reads | `WOODSHED_MCP_WRITES=none`, then `rc-service woodshed-mcp restart`. |
| Shut a service token out | Empty `MCP_ALLOWED_SERVICE_TOKENS`, then `rc-service woodshed-mcp restart`. |
| Undo a session Claude logged | Delete it on the app's Log page. |

## 4. Trying it locally

With a development copy of Woodshed running (`npm run dev`, port 8484):

```sh
cd mcp
python3 -m venv .venv && .venv/bin/pip install -e '.[dev]'
WOODSHED_URL=http://127.0.0.1:8484 WOODSHED_MCP_WRITES=log .venv/bin/python -m woodshed_mcp.http
claude mcp add --transport http woodshed-dev http://127.0.0.1:8485/woodshed/mcp
```

Without the Access settings it serves loopback only, refuses anything a proxy forwarded, and treats every caller as
a person on this machine.

## 5. Keeping it in step

New data an assistant would want means a new or extended tool in `mcp/src/woodshed_mcp/server.py`, a test in
`mcp/tests/test_server.py`, and an update to this file. The shared modules (`remote.py`, `tools.py`, `lookup.py`,
`logsafe.py` and their tests) are changed in `SDNick484/mcp-server-shared`, then brought in with
`python scripts/sync_shared.py --update` from `mcp/`; never by hand.
