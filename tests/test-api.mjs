import assert from 'node:assert/strict';

const base = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';
async function call(action, fields = {}, expectedSuccess = true) {
  const response = await fetch(`${base}/api/game`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...fields }) });
  const data = await response.json();
  if (expectedSuccess) assert.ok(response.ok, `${action}: ${response.status} ${data.error ?? ''}`);
  else assert.ok(!response.ok, `${action} should have been rejected`);
  return data;
}
async function read(code, token, expectedSuccess = true) {
  const response = await fetch(`${base}/api/game?code=${encodeURIComponent(code)}&token=${encodeURIComponent(token)}`);
  const data = await response.json();
  assert.equal(response.ok, expectedSuccess, `GET returned ${response.status}`);
  return data;
}

const host = await call('create', { name: '测试室友一' });
assert.match(host.room.code, /^[A-Z0-9]{6}$/);
assert.ok(host.token);
const code = host.room.code;
const guests = await Promise.all(['测试室友二', '测试室友三', '测试室友四'].map(name => call('join', { code, name })));
const members = [host, ...guests];
const auth = members.map(x => ({ code, token: x.token }));
assert.equal(new Set(members.map(x => x.room.ownId)).size, 4);
await call('join', { code, name: '多余室友' }, false);
await read(code, 'invalid-token', false);
await call('start', auth[1], false);
await call('start', auth[0], false);
await Promise.all(auth.slice(1).map(a => call('ready', { ...a, ready: true })));
const started = await call('start', auth[0]);
assert.equal(started.room.phase, 'playing');
assert.equal(started.room.players.length, 4);
assert.equal(started.room.world.generators.length, 3);
assert.equal(started.room.world.enemies.length, 1);
assert.equal(started.room.world.enemies[0].active, false);
assert.equal(started.room.world.enemies[0].mode, 'dormant');
assert.equal(started.room.world.fuses.length, 3);
assert.equal(started.room.world.keycard, null);
assert.equal(started.room.director.stage, 'quiet');
assert.equal(started.room.mission.step, 'fuses');
assert.ok(started.room.deadline - started.room.serverNow >= 599000 && started.room.deadline - started.room.serverNow <= 600000);
assert.ok(started.room.players.every(p => p.carrying === null && p.scareId === 0));
for (const generator of started.room.world.generators) {
  assert.deepEqual([...generator.sequence].sort(), [0, 1, 2]);
  assert.equal(generator.fuseInserted, false);
  assert.equal(generator.progress, 0);
}
await call('repair', { ...auth[0], choice: 0 }, false);
await call('repair', { ...auth[0], choice: 3 }, false);
assert.ok(started.room.deadline > started.room.serverNow);
const snapshot = JSON.stringify(started.room);
for (const member of members) assert.ok(!snapshot.includes(member.token), 'A private token leaked in public room state');
const views = await Promise.all(auth.map(a => read(a.code, a.token)));
assert.equal(new Set(views.map(v => v.room.ownId)).size, 4);
assert.ok(views.every(v => JSON.stringify(v.room.world.grid) === JSON.stringify(started.room.world.grid)));
await call('restart', auth[2], false);
await call('input', { ...auth[0], input: { x: 'oops', z: null, yaw: 0, seq: 1, sprint: false } }, false);
const before = started.room.players.find(p => p.id === started.room.ownId);
const teleport = await call('input', { ...auth[0], input: { x: 999, z: 999, yaw: 0, seq: 2, sprint: false } });
const after = teleport.room.players.find(p => p.id === teleport.room.ownId);
assert.ok(Math.hypot(after.x - before.x, after.z - before.z) < 4, 'Server allowed a teleport');
for (let batch = 0; batch < 4; batch++) {
  await Promise.all(auth.map((a, i) => {
    const p = started.room.players.find(p => p.id === members[i].room.ownId);
    return call('input', { ...a, input: { x: p.x, z: p.z, yaw: batch * .2, seq: 10 + batch, sprint: false } });
  }));
}
const resumed = await read(code, host.token);
assert.equal(resumed.room.ownId, host.room.ownId);
assert.equal(resumed.room.players.length, 4);
assert.ok(resumed.room.players.every(p => p.hp >= 0 && p.hp <= 3 && p.stamina >= 0 && p.stamina <= 100));
await call('leave', auth[0]);
const transferred = await read(code, guests[0].token);
assert.notEqual(transferred.room.hostId, host.room.ownId);
await Promise.all(auth.slice(1).map(a => call('leave', a)));
console.log('PASS: four independent players, atomic joins, readiness, shared maze, private tokens, host permissions, movement bounds, concurrent inputs, reconnect and host transfer.');
