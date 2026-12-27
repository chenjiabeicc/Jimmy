import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { once } from 'node:events';

const port = Number(process.env.TEST_PORT || 3101);
const base = `http://127.0.0.1:${port}`;
await mkdir('data', { recursive: true });
const temporary = await mkdtemp(resolve('data/.server-test-'));
const staticDir = join(temporary, 'public');
await mkdir(join(staticDir, 'assets'), { recursive: true });
await writeFile(join(staticDir, 'index.html'), '<!doctype html><title>Test</title><h1>Game</h1>');
await writeFile(join(staticDir, 'assets/test-abcdefgh.js'), 'console.log("test");');
let child;
let output = '';
async function start() {
  output = '';
  child = spawn(process.execPath, ['dist/server.mjs'], {
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', DATA_DIR: temporary, STATIC_DIR: staticDir, PUBLIC_ORIGIN: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', chunk => { output += chunk.toString(); });
  child.stderr.on('data', chunk => { output += chunk.toString(); });
  const limit = Date.now() + 5000;
  while (Date.now() < limit) {
    if (child.exitCode !== null) throw new Error(`Server exited: ${output}`);
    try { if ((await fetch(`${base}/healthz`)).ok) return; } catch {}
    await new Promise(resolveWait => setTimeout(resolveWait, 40));
  }
  throw new Error(`Server did not become ready: ${output}`);
}
async function stop() {
  if (!child || child.exitCode !== null) return;
  const done = once(child, 'exit'); child.kill('SIGTERM'); await done;
}
async function api(body, extra = {}) {
  const response = await fetch(`${base}/api/game`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...extra }, body: JSON.stringify(body) });
  return { response, data: await response.json() };
}

try {
  await start();
  const homepage = await fetch(`${base}/`);
  assert.equal(homepage.status, 200); assert.match(homepage.headers.get('content-type'), /text\/html/);
  assert.equal(homepage.headers.get('cache-control'), 'no-store');
  assert.match(await homepage.text(), /<h1>Game<\/h1>/);
  const asset = await fetch(`${base}/assets/test-abcdefgh.js`);
  assert.equal(asset.status, 200); assert.match(asset.headers.get('content-type'), /javascript/);
  assert.match(asset.headers.get('cache-control'), /immutable/);
  assert.equal((await fetch(`${base}/assets/missing.js`)).status, 404);
  assert.equal((await fetch(`${base}/%2e%2e%2frooms.sqlite`)).status, 404);
  assert.equal((await fetch(`${base}/.env`)).status, 404);
  assert.equal((await fetch(`${base}/api/unknown`)).status, 404);
  assert.equal((await fetch(`${base}/api/game`, { method: 'PUT' })).status, 405);

  const badOrigin = await api({ action: 'create', name: 'Rejected' }, { Origin: 'https://unrelated.example' });
  assert.equal(badOrigin.response.status, 403);
  const created = await api({ action: 'create', name: 'Persistence test' }, { Origin: base });
  assert.equal(created.response.status, 200);
  const { room, token } = created.data;
  const tooLarge = await fetch(`${base}/api/game`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'x'.repeat(5000) }) });
  assert.equal(tooLarge.status, 413);
  const badJson = await fetch(`${base}/api/game`, { method: 'POST', body: '{' });
  assert.equal(badJson.status, 400);

  await stop(); await start();
  const resumed = await fetch(`${base}/api/game?code=${room.code}&token=${token}`);
  assert.equal(resumed.status, 200);
  const persisted = await resumed.json();
  assert.equal(persisted.room.ownId, room.ownId);
  assert.equal(persisted.room.players[0].name, 'Persistence test');
  await api({ action: 'leave', code: room.code, token });

  const apiTests = spawn(process.execPath, ['tests/test-api.mjs'], { env: { ...process.env, TEST_BASE_URL: base }, stdio: ['ignore', 'pipe', 'pipe'] });
  let testOutput = '';
  apiTests.stdout.on('data', chunk => { testOutput += chunk.toString(); });
  apiTests.stderr.on('data', chunk => { testOutput += chunk.toString(); });
  const [testCode] = await once(apiTests, 'exit');
  assert.equal(testCode, 0, testOutput);
  console.log(testOutput.trim());
  console.log('PASS: native server startup, persistence across restart, static asset routing/cache, path confinement, same-origin validation, body limits and malformed request handling.');
} finally {
  await stop();
  await rm(temporary, { recursive: true, force: true });
}
