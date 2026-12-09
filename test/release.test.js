// Static checks on what ha-deploy's release mode reads from this repo (no Alpine and no deployer
// needed). deploy/app.toml is the manifest, deploy/build.sh builds one release, and
// deploy/woodshed.openrc is the init script. The real adopt, deploy, and rollback run in
// deploy/rehearse.sh (the CI `release` job); these tests keep the files in step with the
// installer, which stays the way to install the app by hand.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(path.join(ROOT, p), 'utf8');
const MANIFEST = read('deploy/app.toml');
const INSTALLER = read('deploy/setup-woodshed.sh');

// The manifest is flat TOML whose values this test reads are JSON once a trailing comma in a
// multi-line array is dropped.
function tomlValue(key) {
  const m = MANIFEST.match(new RegExp(`^${key} = (\\[[^\\]]*\\]|.*)$`, 'm'));
  assert.ok(m, `no ${key} in deploy/app.toml`);
  return JSON.parse(m[1].replace(/,\s*\]$/, ']'));
}

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    out.push(p);
    if (lstatSync(p).isDirectory()) walk(p, out);
  }
  return out;
}

let built;
// One build for every test that looks at it: it runs npm ci.
function release() {
  if (built) return built;
  const tmp = mkdtempSync(path.join(tmpdir(), 'woodshed-release-'));
  const out = path.join(tmp, 'out');
  mkdirSync(out);
  execFileSync('sh', ['deploy/build.sh'], {
    cwd: ROOT,
    stdio: ['ignore', 'ignore', 'inherit'],
    env: { PATH: process.env.PATH, HOME: tmp, HADEPLOY_OUT: out, HADEPLOY_SHA: '0'.repeat(40) },
  });
  built = out;
  return out;
}

test('release: the manifest names the woodshed service only', () => {
  assert.equal(tomlValue('schema'), 1);
  assert.equal(tomlValue('service_user'), 'woodshed');
  assert.deepEqual(tomlValue('services'), ['woodshed']);
  assert.match(MANIFEST, /^\[init_scripts\]\nwoodshed = "deploy\/woodshed\.openrc"\n/m);
  assert.ok(existsSync(path.join(ROOT, 'deploy/woodshed.openrc')));
  // woodshed-mcp has its own user and venv and is not deployed with the app: the installer keeps it
  assert.doesNotMatch(MANIFEST.split('[init_scripts]')[1], /woodshed-mcp/);
  assert.deepEqual(tomlValue('data_dirs'), ['/var/lib/woodshed']);
  assert.deepEqual(tomlValue('build'), ['sh', 'deploy/build.sh']);
  // the app migrates its schema when it starts, and has no scheduled jobs
  assert.doesNotMatch(MANIFEST, /^migrate =/m);
  assert.doesNotMatch(MANIFEST, /^\[\[cron\]\]/m);
});

test('release: the manifest packages are the ones the installer installs for the app', () => {
  const line = INSTALLER.split('\n').find((l) => l.startsWith('apk add --no-cache '));
  const installed = line.split('>')[0].trim().split(/\s+/).slice(3);
  assert.deepEqual(tomlValue('apk_packages'), installed);
});

test('release: the build ships what the app runs, and nothing the deployer writes', () => {
  const out = release();
  for (const f of [
    'package.json',
    'src/server.js',
    'src/app.js',
    'public/index.html',
    'node_modules/@coderline/alphatab/dist',
    'node_modules/chordsheetjs/lib',
    // what the installer reads from the running code under release mode
    'mcp/pyproject.toml',
    'mcp/src/woodshed_mcp/http.py',
    'deploy/woodshed-mcp.openrc',
    'deploy/woodshed.confd',
  ]) {
    assert.ok(existsSync(path.join(out, f)), f);
  }
  assert.ok(!existsSync(path.join(out, 'COMMIT')) && !existsSync(path.join(out, '.ha-deploy')));
  assert.ok(!existsSync(path.join(out, 'test')) && !existsSync(path.join(out, 'mcp/tests')));
  // dev dependencies stay out
  const pkg = JSON.parse(read('package.json'));
  for (const dev of Object.keys(pkg.devDependencies ?? {})) assert.ok(!existsSync(path.join(out, 'node_modules', dev)), dev);
  // relocatable: every link is relative and stays inside the tree
  for (const p of walk(out)) {
    if (!lstatSync(p).isSymbolicLink()) continue;
    const target = readlinkSync(p);
    assert.ok(!path.isAbsolute(target), `${p} -> ${target}`);
    assert.ok(path.resolve(path.dirname(p), target).startsWith(out + path.sep), `${p} -> ${target}`);
  }
});

test('release: ignore_paths exist, and no release ships them', () => {
  const out = release();
  for (const p of tomlValue('ignore_paths')) {
    assert.ok(existsSync(path.join(ROOT, p)), p);
    assert.ok(!existsSync(path.join(out, p)), p);
  }
});

test('release: the build refuses to run without an output directory', () => {
  const r = spawnSync('sh', ['deploy/build.sh'], { cwd: ROOT, encoding: 'utf8', env: { PATH: process.env.PATH } });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /HADEPLOY_OUT/);
});

test('release: the init script runs from current when there is one, else from the plain install', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'woodshed-initd-'));
  // What OpenRC would run: the init script's settings, with /etc/conf.d/woodshed's WOODSHED_DIR.
  const settings = () =>
    execFileSync('sh', ['-c', '. "$1"; printf "%s\\n%s\\n" "$command_args" "$directory"', 'sh', path.join(ROOT, 'deploy/woodshed.openrc')], {
      encoding: 'utf8',
      env: { PATH: process.env.PATH, WOODSHED_DIR: dir },
    }).split('\n');
  try {
    let [args, cwd] = settings();
    assert.ok(args.endsWith(` ${dir}/src/server.js`), args);
    assert.equal(cwd, dir);
    mkdirSync(path.join(dir, 'releases/a'), { recursive: true });
    symlinkSync('releases/a', path.join(dir, 'current'));
    [args, cwd] = settings();
    assert.ok(args.endsWith(` ${dir}/current/src/server.js`), args);
    assert.equal(cwd, `${dir}/current`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('release: the installer leaves an ha-deploy install alone', () => {
  assert.match(INSTALLER, /^if \[ -e "\$APP_DIR\/current" \] \|\| \[ -L "\$APP_DIR\/current" \]; then RELEASE=1; fi$/m);
  // the init script, the start, and the code update are all behind RELEASE=0
  assert.match(INSTALLER, /if \[ "\$RELEASE" = 0 \]; then\n  install -m 0755 "\$APP_DIR\/deploy\/woodshed\.openrc" "\$INIT"/);
  assert.match(INSTALLER, /^if \[ "\$RELEASE" = 1 \]; then\n  say "\$APP_DIR\/current exists/m);
});

test('release: CI has the release job', () => {
  const ci = read('.github/workflows/test.yml');
  const job = ci.split('\n  release:\n')[1];
  assert.ok(job, 'no release job');
  assert.match(job, /timeout-minutes: 20/);
  assert.ok(job.includes('docker run --rm -v "$PWD:/src:ro" alpine:3.24 sh /src/deploy/rehearse.sh'));
  const rehearse = read('deploy/rehearse.sh');
  assert.match(rehearse, /^HA_DEPLOY_SHA=[0-9a-f]{40}$/m);
  assert.ok(rehearse.trimEnd().endsWith("printf '\\nALL OK\\n'"));
});
