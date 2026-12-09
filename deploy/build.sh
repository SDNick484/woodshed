#!/bin/sh
# Build one release for ha-deploy's release mode (deploy/app.toml names this as `build`).
#
# ha-deploy runs it as the unprivileged deploy-build user, in a read-only export of the commit,
# with only PATH, HOME, HADEPLOY_OUT, and HADEPLOY_SHA set. Everything the app needs to run goes
# into $HADEPLOY_OUT, which ha-deploy then installs as /opt/woodshed/releases/<sha> and stamps
# with COMMIT (what /healthz reports). This script must not write COMMIT itself.
#
# A release is what the installer runs from its checkout: src/ and public/, package.json, and
# the production node_modules (the app serves the alphaTab and ChordSheetJS browser bundles
# straight from it). node_modules is plain JavaScript with relative .bin links, so the tree runs
# from any path. Also mcp/ (its package metadata and sources, not its tests): woodshed-mcp is not
# deployed with the app, but the installer builds its venv from the release that is running.
set -eu
: "${HADEPLOY_OUT:?run by ha-deploy, or set HADEPLOY_OUT to an empty directory}"

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

cp -R src public package.json package-lock.json "$HADEPLOY_OUT/"
mkdir "$HADEPLOY_OUT/mcp"
cp -R mcp/pyproject.toml mcp/src "$HADEPLOY_OUT/mcp/"
# The export is read-only, so npm installs into the output; its cache is scratch.
cd "$HADEPLOY_OUT"
npm ci --omit=dev --no-audit --no-fund --loglevel=error --cache "$work/npm-cache"
