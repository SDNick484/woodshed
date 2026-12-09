#!/bin/sh
# CI: rehearse ha-deploy's release mode against this repo, with the real deployer, in a
# throwaway Alpine container of the deploy host's release.
#
#   docker run --rm -v "$PWD":/src:ro alpine:3.24 sh /src/deploy/rehearse.sh
#
# It installs ha-deploy (pinned below), then:
#   0. runs the installer (deploy/setup-woodshed.sh, cloning a local copy of the repo) for the
#      plain install, and puts a marker in the settings and in the data; /healthz reports the
#      commit under test (A); woodshed-mcp, configured, starts and reports A too
#   1. adopts the running install into release mode at A: the build runs unprivileged, the
#      service restarts from /opt/woodshed/current, and the markers survive; then, as on the
#      host, runs the installer once, which leaves the app alone and rebuilds woodshed-mcp from
#      the release
#   2. deploys a second commit (B) and sees /healthz report B
#   3. deploys a commit that cannot start (C) and sees the deployer put B back by itself
#   4. removes what the plain install left in /opt/woodshed (the git checkout) and checks that a
#      restart still serves B; then runs the installer again and checks it left the releases and
#      the service alone, and rebuilt woodshed-mcp from B
# Prints "ALL OK" last. It tests the commit that is checked out (HEAD), not uncommitted changes.
# What it cannot show: OpenRC as PID 1, the real network, and the real settings and data.
set -eu

# The ha-deploy commit this was written against. Bump it with the contract.
HA_DEPLOY_REPO=https://github.com/SDNick484/ha-deploy
HA_DEPLOY_SHA=d15fa2a3da2618e81332dfb9efc6d25397aa8ba5

ID=woodshed
SERVICE=woodshed
SVC_USER=woodshed
DEST=/opt/woodshed
CONF=/etc/conf.d/woodshed
DATA=/var/lib/woodshed
HEALTH=http://127.0.0.1:8484/healthz
MCP_HEALTH=http://127.0.0.1:8485/woodshed/mcp/healthz
CHECKOUT=/srv/apps/woodshed
ORIGIN=/srv/origin/woodshed.git
WORK=/srv/origin/work
STATE=/var/lib/ha-deploy-status/$ID.json

step() { printf '\n==== %s\n' "$*"; }
dump() {
	# shellcheck disable=SC2012  # newest two by mtime; the deployer names these logs
	for f in $(ls -t /var/log/ha-deploy/$ID/*.log 2>/dev/null | head -n 2); do
		printf '\n---- %s\n' "$f"; tail -n 60 "$f"
	done
	for f in /var/log/woodshed.log /var/log/woodshed-mcp.log; do
		[ -f "$f" ] && { printf '\n---- %s\n' "$f"; tail -n 30 "$f"; }
	done
	[ -f "$STATE" ] && { printf '\n---- %s\n' "$STATE"; cat "$STATE"; }
	return 0
}
fail() {
	printf '\nFAIL: %s\n' "$*" >&2
	echo "::error title=Release rehearsal failed::$*"
	dump
	exit 1
}
ok() { printf 'ok: %s\n' "$*"; }
as_deploy() { su -s /bin/sh deploy -c "cd / && $*"; }
git_deploy() { as_deploy "git -c user.name=Rehearsal -c user.email=rehearsal@example.com $*"; }
json_commit() {
	curl -s -m 5 "$1" 2>/dev/null |
		python3 -c 'import json, sys; print(json.load(sys.stdin).get("commit") or "")' 2>/dev/null || true
}
health_commit() { json_commit "$HEALTH"; }
wait_commit() {
	for _ in $(seq 100); do [ "$(health_commit)" = "$1" ] && return 0; sleep 0.2; done
	return 1
}
mcp_commit() { json_commit "$MCP_HEALTH"; }
wait_mcp() {
	for _ in $(seq 100); do [ "$(mcp_commit)" = "$1" ] && return 0; sleep 0.2; done
	return 1
}
state() { python3 -c 'import json, sys; print(eval(sys.argv[2], {"s": json.load(open(sys.argv[1]))}))' "$STATE" "$1"; }
# The pid of the node server, from /proc: busybox ps cuts long command lines short. The
# supervisor's command line does not hold node's arguments, so the first match is node.
server_pid() {
	for d in /proc/[0-9]*; do
		if tr '\0' ' ' <"$d/cmdline" 2>/dev/null | grep -q '^/usr/bin/node .*/src/server\.js'; then
			echo "${d#/proc/}"
			return 0
		fi
	done
	return 0
}
# The script node was started with, and the directory it really runs in (current resolved to a
# release when it started). The cwd is read as the service user: without CAP_SYS_PTRACE, root may
# not read another user's /proc/<pid>/cwd.
server_script() {
	pid=$(server_pid)
	[ -n "$pid" ] || return 0
	tr '\0' '\n' <"/proc/$pid/cmdline" | grep '/src/server\.js$' || true
}
server_cwd() {
	pid=$(server_pid)
	[ -n "$pid" ] || return 0
	su-exec $SVC_USER readlink "/proc/$pid/cwd" 2>/dev/null || true
}
runs_from() {   # runs_from CODE CWD
	[ "$(server_script)" = "$1/src/server.js" ] && [ "$(server_cwd)" = "$2" ]
}
where() { echo "'$(server_script)' in '$(server_cwd)'"; }
markers() {
	grep -q '^# rehearsal marker$' $CONF || fail "$1 lost the marker in $CONF"
	[ "$(cat $DATA/marker)" = marker ] || fail "$1 lost the marker in $DATA"
	[ -f $DATA/woodshed.db ] || fail "$1 lost $DATA/woodshed.db"
}
installer() {   # installer LOG: run the tracked installer, cloning the local origin
	WOODSHED_REPO_URL=file://$ORIGIN WOODSHED_REF=main sh /src/deploy/setup-woodshed.sh >"$1" 2>&1 </dev/null ||
		{ cat "$1"; fail "the installer failed ($1)"; }
}
# What is in /opt/woodshed, as one line: "current releases " once the plain install's files are gone.
dest_holds() { find $DEST -mindepth 1 -maxdepth 1 | sed "s#^$DEST/##" | sort | tr '\n' ' '; }
# Everything about the releases that the installer must not change.
releases_print() {
	readlink $DEST/current
	find $DEST/releases -exec stat -c '%n %F %s %Y %a %U:%G' {} + | sort
}

step "What the host already has: OpenRC, git, curl"
apk add --no-cache openrc git curl su-exec python3 >/dev/null
# OpenRC in a container: it needs to believe it has booted, and that the network (which the
# service `need`s) is provided by the host
printf 'rc_sys="docker"\nrc_provide="loopback net"\n' >>/etc/rc.conf
mkdir -p /run/openrc && touch /run/openrc/softlevel
# The installer clones, as root, a repo the deploy user owns
git config --global --add safe.directory '*'

step "ha-deploy at ${HA_DEPLOY_SHA%"${HA_DEPLOY_SHA#???????}"}"
git clone -q "$HA_DEPLOY_REPO" /tmp/ha-deploy
git -C /tmp/ha-deploy -c advice.detachedHead=false checkout -q "$HA_DEPLOY_SHA"
sh /tmp/ha-deploy/install.sh >/tmp/ha-deploy-install.log 2>&1 || { cat /tmp/ha-deploy-install.log; fail "ha-deploy's install.sh failed"; }

step "The manifest on its own"
as_deploy "ha-deploy manifest-check /src/deploy/app.toml" || fail "deploy/app.toml is not a valid manifest"
ok "ha-deploy manifest-check deploy/app.toml"

step "The repo: A is the commit under test, B is a good change, C cannot start"
A=$(git -C /src rev-parse HEAD)
install -d -o deploy -g deploy /srv/origin /srv/apps
git clone -q --bare file:///src "$ORIGIN"
chown -R deploy:deploy "$ORIGIN"
git_deploy "clone -q $ORIGIN $WORK"
git_deploy "-C $WORK checkout -q -B main $A"
as_deploy "echo '// rehearsal: release B' >>$WORK/src/server.js"
git_deploy "-C $WORK commit -q -am B"
B=$(as_deploy "git -C $WORK rev-parse HEAD")
as_deploy "echo 'throw new Error(\"rehearsal: release C cannot start\");' >$WORK/src/server.js"
git_deploy "-C $WORK commit -q -am C"
C=$(as_deploy "git -C $WORK rev-parse HEAD")
git_deploy "-C $WORK push -q -f $ORIGIN $A:refs/heads/main"
git_deploy "clone -q -b main $ORIGIN $CHECKOUT"
echo "A=$A B=$B C=$C"

step "0. the plain install (deploy/setup-woodshed.sh), running, with a marker in the settings and in the data"
installer /tmp/setup-0.log
wait_commit "$A" || fail "the plain install does not report A on $HEALTH ('$(health_commit)')"
runs_from $DEST $DEST || fail "the plain install runs $(where)"
cmp -s /etc/init.d/$SERVICE /src/deploy/woodshed.openrc || fail "/etc/init.d/$SERVICE is not deploy/woodshed.openrc"
echo '# rehearsal marker' >>$CONF
su-exec $SVC_USER sh -c "echo marker >$DATA/marker"
# woodshed-mcp starts once its Access settings are filled in; nothing here calls it but /healthz
sed -i -e 's/^MCP_PUBLIC_HOSTS=$/MCP_PUBLIC_HOSTS=mcp.example.com/' \
	-e 's/^CF_ACCESS_TEAM_DOMAIN=$/CF_ACCESS_TEAM_DOMAIN=example.cloudflareaccess.com/' \
	-e 's/^CF_ACCESS_AUD=$/CF_ACCESS_AUD=rehearsal/' \
	-e 's/^MCP_ALLOWED_EMAILS=$/MCP_ALLOWED_EMAILS=sam@example.com/' $CONF
rc-service woodshed-mcp start >/dev/null 2>&1 || fail "woodshed-mcp did not start after the plain install"
wait_mcp "$A" || fail "woodshed-mcp reports '$(mcp_commit)' on $MCP_HEALTH, expected A"
# A host that was installed before this change has the installer's older init script, which
# differs from the tracked one: adoption has to replace it.
echo '# rehearsal: an older init script' >>/etc/init.d/$SERVICE
ok "the installer's service runs $DEST/src/server.js and reports A; woodshed-mcp reports A"

step "1. adopt at A, over the running plain install"
cat >/etc/ha-deploy/projects.conf <<REG
$ID name="Woodshed" mode=release repo=SDNick484/woodshed src=$CHECKOUT dest=$DEST service=$SERVICE user=$SVC_USER health=$HEALTH
REG
/opt/ha-deploy/bin/ha-deploy-root sync-doas
as_deploy "ha-deploy manifest-check $CHECKOUT/deploy/app.toml --project $ID" || fail "deploy/app.toml is outside the registry pins"
as_deploy "ha-deploy adopt $ID --sha $A" || fail "adopt failed"
wait_commit "$A" || fail "health reports '$(health_commit)' after adopt, expected A"
[ "$(readlink -f $DEST/current)" = "$DEST/releases/$A" ] || fail "current points at $(readlink -f $DEST/current)"
runs_from $DEST/current "$DEST/releases/$A" || fail "after adopt node runs $(where)"
[ "$(state 's["result"]')" = adopted ] || fail "state file result is $(state 's["result"]')"
markers adopt
[ "$(sed -n 1p $DEST/current/COMMIT)" = "$A" ] || fail "COMMIT in the release is not A"
for f in src/server.js public/index.html node_modules/@coderline/alphatab/dist mcp/pyproject.toml; do
	[ -e "$DEST/current/$f" ] || fail "the release has no $f"
done
cmp -s /etc/init.d/$SERVICE $DEST/current/deploy/woodshed.openrc || fail "adopt did not install the release's init script"
ok "adopted: the service runs releases/A, health reports A, and the markers survive"

# The host step after adoption: run the installer once. It leaves the app alone and rebuilds
# woodshed-mcp from the release.
before=$(releases_print)
pid=$(server_pid)
installer /tmp/setup-1.log
grep -q 'deployed by ha-deploy' /tmp/setup-1.log || { cat /tmp/setup-1.log; fail "the installer did not say the app is deployed by ha-deploy"; }
[ "$(releases_print)" = "$before" ] && [ "$(server_pid)" = "$pid" ] || fail "the installer, right after adoption, changed the releases or restarted the service"
cmp -s /opt/woodshed-mcp/COMMIT "$DEST/releases/$A/COMMIT" || fail "woodshed-mcp's COMMIT is not the release's"
wait_mcp "$A" || fail "after the installer woodshed-mcp reports '$(mcp_commit)', expected A"
markers "the installer, right after adoption,"
ok "the installer left the app alone, and woodshed-mcp was rebuilt from releases/A"

step "2. deploy B"
git_deploy "-C $WORK push -q $ORIGIN $B:refs/heads/main"
as_deploy "ha-deploy run $ID deploy" >/dev/null || fail "deploy of B failed"
wait_commit "$B" || fail "health reports '$(health_commit)', expected B"
runs_from $DEST/current "$DEST/releases/$B" || fail "after B node runs $(where)"
[ "$(state '(s["result"], s["running"], s["previous"])')" = "('deployed', '$B', '$A')" ] || fail "state file after B: $(state 's')"
loose=$(find $DEST/releases $DEST/current ! -type l \( ! -user root -o -perm -0020 -o -perm -0002 \) | head -n 5)
[ -z "$loose" ] || fail "not root-owned, or writable by others, in a release: $loose"
markers "the deploy of B"
# woodshed-mcp is the installer's and runs its own copy: the deploy leaves it up, at A
wait_mcp "$A" || fail "after the deploy of B woodshed-mcp reports '$(mcp_commit)', expected A"
ok "deployed B: health reports B from releases/B; woodshed-mcp still answers"

step "3. deploy C, which cannot start: the deployer must put B back"
git_deploy "-C $WORK push -q $ORIGIN $C:refs/heads/main"
if as_deploy "ha-deploy run $ID deploy" >/dev/null; then fail "deploy of C reported success"; fi
wait_commit "$B" || fail "health reports '$(health_commit)' after the rollback, expected B"
runs_from $DEST/current "$DEST/releases/$B" || fail "after the rollback node runs $(where)"
[ "$(state 's["result"]')" = rolled_back ] || fail "state file result is $(state 's["result"]')"
[ "$(state '"'"$C"'" in s["bad"]')" = True ] || fail "C is not on the state file's bad list"
markers "the rollback"
ok "C was rolled back: health reports B, C is marked bad, and the markers survive"

step "4. without what the plain install left in $DEST: a restart, and then the installer again"
find $DEST -mindepth 1 -maxdepth 1 ! -name releases ! -name current -exec rm -rf {} +
[ "$(dest_holds)" = "current releases " ] || fail "$DEST holds: $(dest_holds)"
rc-service $SERVICE restart >/dev/null
wait_commit "$B" || fail "after a restart health reports '$(health_commit)', expected B"
runs_from $DEST/current "$DEST/releases/$B" || fail "after a restart node runs $(where)"
ok "the service needs only $DEST/current"

before=$(releases_print)
pid=$(server_pid)
installer /tmp/setup-4.log
grep -q 'deployed by ha-deploy' /tmp/setup-4.log || { cat /tmp/setup-4.log; fail "the installer did not say the app is deployed by ha-deploy"; }
[ "$(releases_print)" = "$before" ] || fail "the installer changed $DEST/releases or $DEST/current"
[ "$(dest_holds)" = "current releases " ] || fail "the installer cloned into $DEST: $(dest_holds)"
cmp -s /etc/init.d/$SERVICE $DEST/current/deploy/woodshed.openrc || fail "the installer replaced the init script"
[ "$(server_pid)" = "$pid" ] || fail "the installer restarted the service"
wait_commit "$B" || fail "after the installer health reports '$(health_commit)', expected B"
cmp -s /opt/woodshed-mcp/COMMIT "$DEST/releases/$B/COMMIT" || fail "woodshed-mcp's COMMIT is not B's"
cmp -s /etc/init.d/woodshed-mcp "$DEST/releases/$B/deploy/woodshed-mcp.openrc" || fail "woodshed-mcp's init script is not B's"
wait_mcp "$B" || fail "after the installer woodshed-mcp reports '$(mcp_commit)', expected B"
markers "the installer"
ok "the installer left the releases, the init script, and the running service alone, and rebuilt woodshed-mcp from B"

rc-service woodshed-mcp stop >/dev/null 2>&1 || true
rc-service $SERVICE stop >/dev/null
printf '\nALL OK\n'
