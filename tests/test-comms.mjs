import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { WebSocket } from 'ws';

const port = Number(process.env.TEST_COMMS_PORT || 3102);
const base = `http://127.0.0.1:${port}`;
const endpoint = `ws://127.0.0.1:${port}/api/comms`;
await mkdir('data', { recursive: true });
const dataDir = await mkdtemp(resolve('data/test-comms-'));
const processEnv = { ...process.env, PORT: String(port), HOST: '127.0.0.1', DATA_DIR: dataDir };
delete processEnv.PUBLIC_ORIGIN;
const child = spawn(process.execPath, ['dist/server.mjs'], { env: processEnv, stdio: ['ignore', 'pipe', 'pipe'] });
let logs = '';
child.stdout.on('data', chunk => { logs += chunk; });
child.stderr.on('data', chunk => { logs += chunk; });
const connections = [];
const delay = ms => new Promise(resolveDelay => setTimeout(resolveDelay, ms));
const trackedPlayers = [];

async function api(action, fields = {}) {
  const response = await fetch(`${base}/api/game`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ action, ...fields }) });
  const result = await response.json();
  assert.ok(response.ok, `${action}: ${response.status}`);
  if (result.token) trackedPlayers.push({ code: result.room.code, token: result.token });
  return result;
}

async function connect(auth, origin = base) {
  const ws = new WebSocket(endpoint, { origin });
  const connection = { ws, messages: [], close: null, send: value => ws.send(JSON.stringify(value)) };
  connections.push(connection);
  ws.on('message', raw => connection.messages.push(JSON.parse(raw.toString())));
  ws.on('close', (code, reason) => { connection.close = { code, reason: reason.toString() }; });
  ws.on('error', () => {});
  await new Promise((resolveOpen, reject) => { ws.once('open', resolveOpen); ws.once('error', reject); });
  if (auth) connection.send({ type: 'auth', code: auth.room?.code ?? auth.code, token: auth.token });
  return connection;
}

async function waitFor(connection, predicate, timeout = 2500) {
  const until = Date.now() + timeout;
  while (Date.now() < until) {
    const result = connection.messages.find(predicate);
    if (result) return result;
    await delay(10);
  }
  throw new Error('Timed out waiting for expected communication frame');
}

async function waitClosed(connection, code, timeout = 2500) {
  const until = Date.now() + timeout;
  while (!connection.close && Date.now() < until) await delay(10);
  assert.equal(connection.close?.code, code);
}

function count(connection, type) { return connection.messages.filter(message => message.type === type).length; }
async function expectError(connection, data) {
  const before = count(connection, 'error');
  connection.send(data);
  const until = Date.now() + 2500;
  while (count(connection, 'error') === before && Date.now() < until) await delay(10);
  assert.equal(count(connection, 'error'), before + 1);
}

try {
  let healthy = false;
  for (let attempt = 0; attempt < 100; attempt++) {
    if (child.exitCode !== null) throw new Error(`Server exited before ready: ${logs}`);
    try { const response = await fetch(`${base}/healthz`); healthy = response.ok; } catch {}
    if (healthy) break;
    await delay(50);
  }
  assert.ok(healthy, 'Temporary communications server did not become ready');
  const host = await api('create', { name: '通信甲' });
  const guests = await Promise.all(['通信乙', '通信丙', '通信丁'].map(name => api('join', { code: host.room.code, name })));
  const outsider = await api('create', { name: '另一房间' });
  const db = new DatabaseSync(resolve(dataDir, 'rooms.sqlite'));
  const before = db.prepare('SELECT data, version FROM game_rooms WHERE code = ?').get(host.room.code);
  const sameRoom = await Promise.all([host, ...guests].map(auth => connect(auth)));
  const otherRoom = await connect(outsider);
  const ready = await Promise.all([...sameRoom, otherRoom].map(client => waitFor(client, packet => packet.type === 'ready')));
  assert.equal(new Set(ready.slice(0, 4).map(packet => packet.ownId)).size, 4);
  for (const client of sameRoom) await waitFor(client, packet => packet.type === 'peers' && packet.peers.length === 4);
  assert.equal(ready[4].peers.length, 1);
  assert.ok(ready.every(packet => packet.peers.every(peer => peer.mic === false)));
  const after = db.prepare('SELECT data, version FROM game_rooms WHERE code = ?').get(host.room.code);
  assert.equal(after.data, before.data, 'Communication authentication mutated room state');
  assert.equal(after.version, before.version, 'Communication authentication wrote room version');
  db.close();

  const invalid = await connect({ code: host.room.code, token: 'not-a-member' });
  await waitClosed(invalid, 4401);
  assert.equal(count(invalid, 'ready'), 0);
  await new Promise((resolveRejected, reject) => {
    const ws = new WebSocket(endpoint, { origin: 'https://unrelated.example' });
    ws.on('open', () => { ws.terminate(); reject(new Error('Foreign Origin was accepted')); });
    ws.on('unexpected-response', (_, response) => { assert.equal(response.statusCode, 403); response.resume(); resolveRejected(); });
    ws.on('error', () => {});
  });

  await expectError(sameRoom[0], { type: 'text', text: 'unsupported' });
  assert.equal(count(sameRoom[1], 'text'), 0);

  const audio = Buffer.alloc(3200, 7).toString('base64');
  await expectError(sameRoom[0], { type: 'voice', audio, seq: 0 });
  assert.equal(count(sameRoom[1], 'voice'), 0);
  sameRoom[0].send({ type: 'mic', enabled: true });
  await waitFor(sameRoom[1], packet => packet.type === 'peers' && packet.peers.some(peer => peer.playerId === host.room.ownId && peer.mic));
  sameRoom[0].send({ type: 'voice', audio, seq: 0 });
  const voices = await Promise.all(sameRoom.slice(1).map(client => waitFor(client, packet => packet.type === 'voice' && packet.seq === 0)));
  assert.ok(voices.every(packet => packet.audio === audio && packet.playerId === host.room.ownId));
  assert.equal(count(sameRoom[0], 'voice'), 0, 'Voice echoed to sender');
  assert.equal(count(otherRoom, 'voice'), 0, 'Voice leaked to another room');
  await expectError(sameRoom[0], { type: 'voice', audio, seq: 0 });
  await expectError(sameRoom[0], { type: 'voice', audio: `${audio.slice(0, -1)}!`, seq: 1 });
  await expectError(sameRoom[0], { type: 'voice', audio: Buffer.alloc(321).toString('base64'), seq: 1 });
  await expectError(sameRoom[0], { type: 'voice', audio: Buffer.alloc(6402).toString('base64'), seq: 1 });
  for (let seq = 1; seq <= 25; seq++) sameRoom[0].send({ type: 'voice', audio, seq });
  await delay(180);
  assert.equal(count(sameRoom[1], 'voice'), 20, 'Voice limit must permit at most twenty frames per second');
  sameRoom[0].send({ type: 'mic', enabled: false });
  await waitFor(sameRoom[1], packet => packet.type === 'peers' && packet.peers.length === 4 && packet.peers.every(peer => !peer.mic));
  await expectError(sameRoom[0], { type: 'voice', audio, seq: 99 });
  assert.equal(count(sameRoom[1], 'voice'), 20);

  sameRoom[1].send({ type: 'mic', enabled: true });
  sameRoom[1].send({ type: 'voice', audio, seq: 8 });
  await waitFor(sameRoom[2], packet => packet.type === 'voice' && packet.playerId === guests[0].room.ownId && packet.seq === 8);
  const replacement = await connect(guests[0]);
  const restored = await waitFor(replacement, packet => packet.type === 'ready');
  await waitClosed(sameRoom[1], 4409);
  assert.ok(!('history' in restored), 'Voice-only protocol must not expose chat history');
  assert.ok(restored.peers.every(peer => !peer.mic));
  replacement.send({ type: 'mic', enabled: true });
  replacement.send({ type: 'voice', audio, seq: 0 });
  await waitFor(sameRoom[2], packet => packet.type === 'voice' && packet.playerId === guests[0].room.ownId && packet.seq === 0);
  const beforeLeave = count(sameRoom[2], 'voice');
  await api('leave', { code: host.room.code, token: guests[0].token });
  await waitClosed(replacement, 4401);
  assert.ok(!sameRoom[2].messages.at(-1)?.peers?.some(peer => peer.playerId === guests[0].room.ownId), 'Departed microphone remained in peer list');
  assert.equal(count(sameRoom[2], 'voice'), beforeLeave);
  const departed = await connect(guests[0]);
  await waitClosed(departed, 4401);

  const noAuth = await connect();
  await waitClosed(noAuth, 4408, 5700);
  assert.equal(count(otherRoom, 'text'), 0);
  assert.equal(count(otherRoom, 'voice'), 0);
  console.log('PASS: four-member WebSocket voice, separate-room isolation, read-only authentication, invalid token/Origin, PCM format/rate, no echo, mic off, single-socket replacement, reconnect sequence reset, immediate leave invalidation and authentication timeout.');
} finally {
  for (const auth of trackedPlayers) {
    try { await fetch(`${base}/api/game`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'leave', ...auth }) }); } catch {}
  }
  for (const connection of connections) connection.ws.terminate();
  if (child.exitCode === null) {
    child.kill('SIGTERM');
    await Promise.race([new Promise(resolveExit => child.once('exit', resolveExit)), delay(4000)]);
    if (child.exitCode === null) child.kill('SIGKILL');
  }
  await rm(dataDir, { recursive: true, force: true });
}
