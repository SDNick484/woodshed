#!/bin/sh
# Installs or updates Woodshed on an Alpine LXC (for example a Proxmox container).
#
# First install, or update to the latest main (same command both times):
#   wget -qO- https://raw.githubusercontent.com/SDNick484/woodshed/main/deploy/setup-woodshed.sh | sh
#
# Optional settings, passed as environment variables:
#   ANTHROPIC_API_KEY=sk-ant-...   enables photo scanning (saved to /etc/conf.d/woodshed)
#   WOODSHED_PUBLIC_HOST=guitar.example.com
#                                  your public hostname (saved to /etc/conf.d/woodshed;
#                                  only used to print the Cloudflare steps)
#   WOODSHED_PORT=8484             port to listen on (first install only; later edit conf.d)
#   WOODSHED_REF=main              branch or tag to deploy
#   WOODSHED_REPO_URL=...          where to clone it from (default: GitHub; CI rehearses
#                                  with a local copy)
#   e.g.  wget -qO- .../setup-woodshed.sh | ANTHROPIC_API_KEY=sk-ant-... sh
#
# Safe to re-run: keeps your database, photos and /etc/conf.d/woodshed, and only
# appends settings that conf.d doesn't have yet.
#
# It also installs woodshed-mcp, the MCP service for Claude (docs/mcp-setup.md), in
# /opt/woodshed-mcp, and starts it once its settings in /etc/conf.d/woodshed are filled in.
# If pip fails, it prints a warning and installs the app without it.
#
# Under ha-deploy's release mode (deploy/app.toml) the code is /opt/woodshed/releases/<sha>,
# with /opt/woodshed/current pointing at the running one, and every green merge to main is
# deployed from there. This installer then leaves /opt/woodshed, /etc/init.d/woodshed, and the
# running woodshed service alone. It still adds new settings to /etc/conf.d/woodshed, and
# rebuilds woodshed-mcp from the running release.
# Tip: take a Proxmox snapshot of the container first (pct snapshot <ctid> pre-woodshed).
# An update that changes the database schema also writes a copy of the old database
# next to it (woodshed.db.pre-v2) before migrating.
set -eu

REPO_URL="${WOODSHED_REPO_URL:-https://github.com/SDNick484/woodshed.git}"
REPO=SDNick484/woodshed
REF="${WOODSHED_REF:-main}"
APP_DIR=/opt/woodshed
MCP_DIR=/opt/woodshed-mcp
MCP_INIT=/etc/init.d/woodshed-mcp
MCP_USER=woodshed-mcp
DATA_DIR=/var/lib/woodshed
CONF=/etc/conf.d/woodshed
INIT=/etc/init.d/woodshed
SVC_USER=woodshed
NODE_MIN_MAJOR=22
NODE_MIN_MINOR=5

say()  { printf '\033[1;33m==>\033[0m %s\n' "$*"; }
ok()   { printf '\033[1;32m  ✓\033[0m %s\n' "$*"; }
warn() { printf '\033[1;31m  !\033[0m %s\n' "$*" >&2; }
die()  { printf '\033[1;31mERROR:\033[0m %s\n' "$*" >&2; exit 1; }

# add_setting CONF KEY DEFAULT COMMENT
# Appends "# COMMENT" and KEY=DEFAULT to CONF, but only when no line there starts
# with KEY=, so a value you set is never touched.
add_setting() {
  if ! grep -q "^$2=" "$1"; then
    printf '\n# %s\n%s=%s\n' "$4" "$2" "$3" >>"$1"
    ok "added $2 to $1"
  fi
}

# conf_get KEY: the last KEY= value in $CONF, without one layer of surrounding quotes.
conf_get() {
  sed -n "s/^$1=//p" "$CONF" | tail -n1 | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\\(.*\\)'\$/\\1/"
}

# When piped into sh, the script itself is on stdin, so every command that
# might read stdin gets </dev/null.

# ---------------------------------------------------------------- preflight
[ "$(id -u)" -eq 0 ] || die "run as root (from the Proxmox host: pct enter <ctid>)"
[ -f /etc/alpine-release ] || die "this script is for Alpine Linux"
command -v rc-service >/dev/null 2>&1 || die "OpenRC not found"
case "${ANTHROPIC_API_KEY:-}" in
  *[!A-Za-z0-9_-]*) die "ANTHROPIC_API_KEY contains unexpected characters" ;;
esac
case "${WOODSHED_PUBLIC_HOST:-}" in
  *[!A-Za-z0-9.-]*) die "WOODSHED_PUBLIC_HOST must be a hostname like guitar.example.com" ;;
esac
case "${WOODSHED_PORT:-8484}" in
  ''|*[!0-9]*) die "WOODSHED_PORT must be a number" ;;
esac
say "Alpine $(cat /etc/alpine-release) on $(hostname)"

# ha-deploy's release mode owns the code once $APP_DIR/current exists (see the top of this file).
RELEASE=0
if [ -e "$APP_DIR/current" ] || [ -L "$APP_DIR/current" ]; then RELEASE=1; fi

# ---------------------------------------------------------------- packages
say "Installing packages"
apk add --no-cache git nodejs npm >/dev/null </dev/null
ok "git $(git --version | awk '{print $3}'), npm $(npm -v)"

# node:sqlite needs Node 22.5+. Don't swap the system Node package here: other
# apps in this container may depend on it.
NODE_VER=$(node -p 'process.versions.node')
NODE_MAJOR=${NODE_VER%%.*}
NODE_REST=${NODE_VER#*.}
NODE_MINOR=${NODE_REST%%.*}
if [ "$NODE_MAJOR" -lt "$NODE_MIN_MAJOR" ] ||
   { [ "$NODE_MAJOR" -eq "$NODE_MIN_MAJOR" ] && [ "$NODE_MINOR" -lt "$NODE_MIN_MINOR" ]; }; then
  die "Node $NODE_VER is too old (need $NODE_MIN_MAJOR.$NODE_MIN_MINOR+). Alpine 3.21+ ships Node 22.
  Upgrade the container's Alpine release, or install 'nodejs-current' if nothing
  else here needs the current Node package, then re-run this script."
fi
ok "node $NODE_VER"

# ---------------------------------------------------------------- service user
if ! grep -q "^$SVC_USER:" /etc/group; then
  addgroup -S "$SVC_USER"
fi
if ! id "$SVC_USER" >/dev/null 2>&1; then
  adduser -S -D -H -h "$DATA_DIR" -s /sbin/nologin -G "$SVC_USER" "$SVC_USER"
  ok "created user $SVC_USER"
else
  ok "user $SVC_USER exists"
fi

# ---------------------------------------------------------------- code
if [ "$RELEASE" = 1 ]; then
  say "$APP_DIR/current exists: the app is deployed by ha-deploy, so $APP_DIR is left as it is"
  CODE_DIR="$APP_DIR/current"
  ok "running $(sed -n 1p "$CODE_DIR/COMMIT" 2>/dev/null | cut -c1-7)"
elif [ -d "$APP_DIR/.git" ]; then
  say "Updating $APP_DIR to $REF"
  OLD_REV=$(git -C "$APP_DIR" rev-parse --short HEAD)
  if ! git -C "$APP_DIR" diff --quiet || ! git -C "$APP_DIR" diff --cached --quiet; then
    die "$APP_DIR has local edits; commit or 'git -C $APP_DIR stash' them, then re-run"
  fi
  git -C "$APP_DIR" fetch --quiet origin "$REF" </dev/null
  # FETCH_HEAD works for branches and tags alike; the clean check above means nothing is lost.
  git -C "$APP_DIR" reset --quiet --hard FETCH_HEAD
  NEW_REV=$(git -C "$APP_DIR" rev-parse --short HEAD)
  if [ "$OLD_REV" = "$NEW_REV" ]; then ok "already at $NEW_REV"; else ok "$OLD_REV → $NEW_REV"; fi
elif [ -e "$APP_DIR" ]; then
  die "$APP_DIR exists but isn't a git checkout; move it aside and re-run"
else
  say "Cloning $REPO_URL into $APP_DIR"
  git clone --quiet --branch "$REF" "$REPO_URL" "$APP_DIR" </dev/null
  ok "at $(git -C "$APP_DIR" rev-parse --short HEAD)"
fi

if [ "$RELEASE" = 0 ]; then
  CODE_DIR="$APP_DIR"
  # The commit, for /healthz (the same two lines ha-deploy writes into a release).
  # shellcheck source=/dev/null
  . "$APP_DIR/mcp/deploy/alpine/commit.sh"
  write_commit "$APP_DIR" "$(git -C "$APP_DIR" rev-parse HEAD)" "$REPO"

  say "Installing Node dependencies"
  (cd "$APP_DIR" && npm ci --omit=dev --no-audit --no-fund --loglevel=error >/dev/null </dev/null)
  ok "node_modules ready"

  say "Running self-tests"
  if (cd "$APP_DIR" && node --experimental-sqlite --disable-warning=ExperimentalWarning \
        --test test/*.test.js >/tmp/woodshed-test.log 2>&1 </dev/null); then
    ok "$(sed -n 's/^# pass //p' /tmp/woodshed-test.log) tests passed"
    rm -f /tmp/woodshed-test.log
  else
    die "self-tests failed; see /tmp/woodshed-test.log"
  fi
fi

# ---------------------------------------------------------------- config
say "Configuring the service"
# The tracked init script. Under release mode ha-deploy installs it from the release.
if [ "$RELEASE" = 0 ]; then
  install -m 0755 "$APP_DIR/deploy/woodshed.openrc" "$INIT"
  ok "installed $INIT"
fi

if [ ! -f "$CONF" ]; then
  install -m 0600 "$CODE_DIR/deploy/woodshed.confd" "$CONF"
  sed -i "s/^PORT=.*/PORT=${WOODSHED_PORT:-8484}/" "$CONF"
  ok "created $CONF"
else
  ok "keeping existing $CONF"
fi
chown root:root "$CONF"
chmod 0600 "$CONF" # holds the API key

# Settings added after the first release; existing values are left alone.
add_setting "$CONF" WOODSHED_LESSON_DAY "" "Lesson weekday, e.g. tue; empty = today"
add_setting "$CONF" WOODSHED_TZ "" \
  "Time zone for \"today\" in the coach summary and woodshed-mcp, e.g. America/Los_Angeles; empty = the system's"
# woodshed-mcp (docs/mcp-setup.md). MCP_AUTOMATION_TIERS is left out on purpose: absent means
# the shared default (read,power-off), and an empty value would mean "nothing".
add_setting "$CONF" WOODSHED_MCP_WRITES none \
  "woodshed-mcp write level: none (read only) or log (adds log_practice). Nothing can edit or delete."
add_setting "$CONF" WOODSHED_URL "" "Where woodshed-mcp reaches the app; empty = http://127.0.0.1:<PORT>"
add_setting "$CONF" MCP_HTTP_BIND 127.0.0.1 "Where woodshed-mcp listens; the tunnel route points here"
add_setting "$CONF" MCP_HTTP_PORT 8485 "woodshed-mcp port"
add_setting "$CONF" MCP_HTTP_PATH /woodshed/mcp "woodshed-mcp endpoint path"
add_setting "$CONF" MCP_PUBLIC_HOSTS "" "Public hostname of the MCP tunnel route, e.g. mcp.example.com"
add_setting "$CONF" CF_ACCESS_TEAM_DOMAIN "" "Cloudflare Access team domain, e.g. example.cloudflareaccess.com"
add_setting "$CONF" CF_ACCESS_AUD "" "AUD tag of the Access application for the MCP hostname"
add_setting "$CONF" MCP_ALLOWED_EMAILS "" "Only these Access emails may call woodshed-mcp (comma-separated). Set it."
add_setting "$CONF" MCP_ALLOWED_SERVICE_TOKENS "" "Access service-token client IDs let in as automated callers; empty = none"

if [ -n "${ANTHROPIC_API_KEY:-}" ]; then
  if grep -q '^ANTHROPIC_API_KEY=' "$CONF"; then
    sed -i "s|^ANTHROPIC_API_KEY=.*|ANTHROPIC_API_KEY=$ANTHROPIC_API_KEY|" "$CONF"
  else
    printf 'ANTHROPIC_API_KEY=%s\n' "$ANTHROPIC_API_KEY" >>"$CONF"
  fi
  ok "saved API key to $CONF (scanning enabled)"
fi

if [ -n "${WOODSHED_PUBLIC_HOST:-}" ]; then
  if grep -q '^WOODSHED_PUBLIC_HOST=' "$CONF"; then
    sed -i "s|^WOODSHED_PUBLIC_HOST=.*|WOODSHED_PUBLIC_HOST=$WOODSHED_PUBLIC_HOST|" "$CONF"
  else
    printf 'WOODSHED_PUBLIC_HOST=%s\n' "$WOODSHED_PUBLIC_HOST" >>"$CONF"
  fi
  ok "public hostname $WOODSHED_PUBLIC_HOST"
fi
PUBLIC_HOST=$(sed -n 's/^WOODSHED_PUBLIC_HOST=//p' "$CONF" | tail -n1)
PUBLIC_HOST=${PUBLIC_HOST:-guitar.example.com}

PORT=$(sed -n 's/^PORT=//p' "$CONF" | tail -n1)
PORT=${PORT:-8484}

install -d -o "$SVC_USER" -g "$SVC_USER" -m 0750 "$DATA_DIR"
ok "data in $DATA_DIR"

# ---------------------------------------------------------------- port check
port_in_use() {
  # busybox netstat lists docker-proxy too, which catches published container ports.
  netstat -ltn 2>/dev/null | awk '{print $4}' | grep -Eq "[:.]$1\$"
}
if [ "$RELEASE" = 0 ] && ! rc-service woodshed status >/dev/null 2>&1 && port_in_use "$PORT"; then
  die "port $PORT is already in use in this container:
$(netstat -ltnp 2>/dev/null | grep -E "[:.]${PORT}[[:space:]]" || true)
  Pick another: edit PORT in $CONF (or set WOODSHED_PORT on first install) and re-run."
fi

# ---------------------------------------------------------------- start
if [ "$RELEASE" = 1 ]; then
  say "Checking woodshed (ha-deploy starts and restarts it)"
else
  say "Starting woodshed"
  rc-update add woodshed default >/dev/null 2>&1 || true
  rc-service woodshed restart >/dev/null 2>&1 </dev/null || rc-service woodshed start </dev/null
fi

i=0
until wget -qO- "http://127.0.0.1:$PORT/healthz" >/dev/null 2>&1; do
  i=$((i + 1))
  if [ "$i" -ge 15 ]; then
    tail -n 20 /var/log/woodshed.log 2>/dev/null || true
    die "woodshed didn't answer on port $PORT; log above (/var/log/woodshed.log)"
  fi
  sleep 1
done
ok "healthy on port $PORT"

# ---------------------------------------------------------------- woodshed-mcp
# Optional: any failure here is a warning, and the app stays installed and running.
MCP_STATUS="off (see docs/mcp-setup.md)"
say "Installing woodshed-mcp"
if ! grep -q "^$MCP_USER:" /etc/group; then
  addgroup -S "$MCP_USER"
fi
if ! id "$MCP_USER" >/dev/null 2>&1; then
  # Its own group, no home, no shell, and not in the woodshed group: no access to $DATA_DIR.
  adduser -S -D -H -h /var/empty -s /sbin/nologin -G "$MCP_USER" "$MCP_USER"
  ok "created user $MCP_USER"
fi

mcp_ok=true
apk add --no-cache python3 py3-pip >/dev/null </dev/null || mcp_ok=false
if $mcp_ok && ! "$MCP_DIR/venv/bin/python" -c '' >/dev/null 2>&1; then
  # Missing, or broken by a Python upgrade: (re)build it.
  install -d -m 0755 "$MCP_DIR"
  python3 -m venv --clear "$MCP_DIR/venv" </dev/null || mcp_ok=false
fi
if $mcp_ok; then
  # Built from a scratch copy of the running code's mcp/: setuptools writes build/ and
  # *.egg-info beside the sources, and a release is read-only.
  MCP_SRC=$(mktemp -d)
  cp -R "$CODE_DIR/mcp" "$MCP_SRC/mcp"
  # Every commit has the same version number, so pip would call an installed copy "already
  # satisfied": the second install replaces the code itself, keeping the dependencies.
  { "$MCP_DIR/venv/bin/pip" install --quiet --disable-pip-version-check --upgrade "$MCP_SRC/mcp" </dev/null &&
    "$MCP_DIR/venv/bin/pip" install --quiet --disable-pip-version-check --force-reinstall --no-deps \
      "$MCP_SRC/mcp" </dev/null; } || mcp_ok=false
  rm -rf "$MCP_SRC"
fi

if ! $mcp_ok; then
  warn "couldn't install woodshed-mcp (pip or apk failed); skipped it. The app is unaffected; re-run later."
  MCP_STATUS="not installed (pip or apk failed; re-run the installer)"
else
  # The commit installed, for woodshed-mcp's /healthz (shared with the sibling MCP servers):
  # the running code's COMMIT, which has the format write_commit (commit.sh) writes.
  if [ -f "$CODE_DIR/COMMIT" ]; then
    install -m 0644 "$CODE_DIR/COMMIT" "$MCP_DIR/COMMIT.tmp"
    mv -f "$MCP_DIR/COMMIT.tmp" "$MCP_DIR/COMMIT"
  else
    rm -f "$MCP_DIR/COMMIT"
  fi
  install -m 0755 "$CODE_DIR/deploy/woodshed-mcp.openrc" "$MCP_INIT"
  ok "woodshed-mcp in $MCP_DIR; installed $MCP_INIT"

  MCP_PORT=$(conf_get MCP_HTTP_PORT)
  MCP_PORT=${MCP_PORT:-8485}
  MCP_PATH=$(conf_get MCP_HTTP_PATH)
  MCP_PATH=${MCP_PATH:-/woodshed/mcp}
  MCP_HOST=$(conf_get MCP_HTTP_BIND)
  case "$MCP_HOST" in ''|0.0.0.0|::) MCP_HOST=127.0.0.1 ;; esac
  case "$MCP_PORT" in ''|*[!0-9]*) mcp_port_ok=false ;; *) mcp_port_ok=true ;; esac
  MCP_LEVEL=$(conf_get WOODSHED_MCP_WRITES)
  mcp_started=false
  if rc-service woodshed-mcp status >/dev/null 2>&1; then
    rc-service woodshed-mcp restart >/dev/null 2>&1 </dev/null || true
    mcp_started=true
  elif [ -z "$(conf_get MCP_PUBLIC_HOSTS)" ] || [ -z "$(conf_get CF_ACCESS_TEAM_DOMAIN)" ] ||
       [ -z "$(conf_get CF_ACCESS_AUD)" ]; then
    ok "woodshed-mcp is installed but off until it is configured: set MCP_PUBLIC_HOSTS,"
    ok "CF_ACCESS_TEAM_DOMAIN, CF_ACCESS_AUD and MCP_ALLOWED_EMAILS in $CONF, then re-run"
    ok "this installer (docs/mcp-setup.md)"
    MCP_STATUS="installed, off until configured (docs/mcp-setup.md)"
  elif ! $mcp_port_ok; then
    warn "MCP_HTTP_PORT in $CONF isn't a number ('$MCP_PORT'); woodshed-mcp not started"
    MCP_STATUS="not started (MCP_HTTP_PORT isn't a number)"
  elif port_in_use "$MCP_PORT"; then
    warn "port $MCP_PORT is already in use; set another MCP_HTTP_PORT in $CONF and re-run. woodshed-mcp not started."
    MCP_STATUS="not started (port $MCP_PORT in use)"
  else
    rc-update add woodshed-mcp default >/dev/null 2>&1 || true
    rc-service woodshed-mcp start >/dev/null 2>&1 </dev/null || true
    mcp_started=true
  fi
  if $mcp_started; then
    i=0
    until wget -qO- "http://$MCP_HOST:$MCP_PORT$MCP_PATH/healthz" >/dev/null 2>&1; do
      i=$((i + 1))
      if [ "$i" -ge 10 ]; then
        tail -n 10 /var/log/woodshed-mcp.log 2>/dev/null || true
        warn "woodshed-mcp didn't answer on port $MCP_PORT; log above (/var/log/woodshed-mcp.log)"
        MCP_STATUS="not answering (see /var/log/woodshed-mcp.log)"
        break
      fi
      sleep 1
    done
    if [ "$i" -lt 10 ]; then
      ok "woodshed-mcp healthy on $MCP_HOST:$MCP_PORT$MCP_PATH (writes: ${MCP_LEVEL:-none})"
      MCP_STATUS="running on $MCP_HOST:$MCP_PORT$MCP_PATH (writes: ${MCP_LEVEL:-none})"
    fi
  fi
fi

SCAN=$(wget -qO- "http://127.0.0.1:$PORT/api/config" 2>/dev/null || true)
IP=$(ip -4 -o addr show eth0 2>/dev/null | awk '{print $4}' | cut -d/ -f1)

# ---------------------------------------------------------------- summary
cat <<EOF

Woodshed is running.
  Local:   http://${IP:-<container-ip>}:$PORT
  Logs:    /var/log/woodshed.log
  Data:    $DATA_DIR  (woodshed.db + photos/)
  Config:  $CONF
EOF
case "$SCAN" in
  *'"scan":true'*) echo "  Scan:    enabled" ;;
  *) echo "  Scan:    off (re-run with ANTHROPIC_API_KEY=sk-ant-... to enable)" ;;
esac
echo "  MCP:     $MCP_STATUS"
cat <<EOF

Next, in the Cloudflare dashboard (Zero Trust):
  1. Tunnel → Public hostname: $PUBLIC_HOST → http://${IP:-<container-ip>}:$PORT
  2. Access → Applications: self-hosted app for $PUBLIC_HOST,
     Allow policy for your email (Woodshed has no login of its own).

EOF
if [ "$RELEASE" = 1 ]; then
  echo "Updates come from ha-deploy (every green merge to main). Re-run this command to"
  echo "add new settings and rebuild woodshed-mcp from the running release."
else
  echo "To update later, run this same command again."
fi
