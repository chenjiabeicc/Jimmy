import assert from 'node:assert/strict';
import { createHorrorAudio } from '../lib/audio.ts';
class Param {
  value = 0; calls = [];
  setValueAtTime(v, t) { this.value = v; this.calls.push(['set', v, t]); }
  setTargetAtTime(v, t, tau) { this.value = v; this.calls.push(['target', v, t, tau]); }
  linearRampToValueAtTime(v, t) { this.calls.push(['linear', v, t]); }
  exponentialRampToValueAtTime(v, t) { this.calls.push(['exponential', v, t]); }
  cancelScheduledValues(t) { this.calls.push(['cancel', t]); }
}
class Node {
  connections = []; disconnected = false;
  connect(n) { this.connections.push(n); return n; }
  disconnect() { this.disconnected = true; }
}
class Source extends Node {
  frequency = new Param(); playbackRate = new Param(); starts = []; stops = [];
  start(...args) { this.starts.push(args); }
  stop(...args) { this.stops.push(args); }
}
class Buffer {
  constructor(channels, length, rate) { this.numberOfChannels = channels; this.sampleRate = rate; this.duration = length / rate; this.channels = Array.from({ length: channels }, () => new Float32Array(length)); }
  getChannelData(c) { return this.channels[c]; }
}
const contexts = [];
class Context {
  state = 'suspended'; sampleRate = 1000; currentTime = 0; destination = new Node(); sources = []; gains = []; nodes = []; panners = []; filters = []; closes = 0;
  constructor() { contexts.push(this); }
  createGain() { const n = new Node(); n.gain = new Param(); this.gains.push(n); return n; }
  createBiquadFilter() { const n = new Node(); n.frequency = new Param(); n.Q = new Param(); this.filters.push(n); return n; }
  createStereoPanner() { const n = new Node(); n.pan = new Param(); this.panners.push(n); return n; }
  createDynamicsCompressor() { const n = new Node(); for (const k of ['threshold', 'ratio', 'knee', 'attack', 'release']) n[k] = new Param(); this.nodes.push(n); return n; }
  createBufferSource() { const n = new Source(); this.sources.push(n); return n; }
  createOscillator() { const n = new Source(); this.sources.push(n); return n; }
  createBuffer(c, length, rate) { return new Buffer(c, length, rate); }
  async decodeAudioData() { return new Buffer(1, 45000, 1000); }
  async resume() { this.state = 'running'; }
  async close() { this.closes++; this.state = 'closed'; }
}
const listeners = new Map();
globalThis.document = { hidden: false, addEventListener: (k, fn) => listeners.set(k, fn), removeEventListener: (k, fn) => { if (listeners.get(k) === fn) listeners.delete(k); } };
globalThis.window = { AudioContext: Context };
let fetches = 0, fetchSignal;
globalThis.fetch = async (_, opts) => { fetches++; fetchSignal = opts.signal; return { ok: true, arrayBuffer: async () => new ArrayBuffer(1) }; };
let micRequests = 0;
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaDevices: { getUserMedia() { micRequests++; throw Error('Audio ambience must never request microphone'); } } } });
const tick = () => new Promise(resolve => setImmediate(resolve));
const frame = { playing: true, moving: false, sprinting: false, danger: 0, hp: 3, directorStage: 'quiet', eventId: 0, scareId: 0 };
const audio = createHorrorAudio();
assert.equal(contexts.length, 0); assert.equal(fetches, 0, 'No audio download or autoplay before gesture');
await audio.unlock(); await tick(); await audio.unlock(); await tick();
const ctx = contexts[0];
assert.equal(contexts.length, 1); assert.equal(fetches, 1); assert.equal(micRequests, 0);
assert.equal(ctx.gains.length, 8, 'Master, music, Foley, beds, three decoded texture buses');
audio.update(frame);
const [quiet, warning, hunt] = ctx.gains.slice(5, 8);
assert.deepEqual([quiet.gain.value, warning.gain.value, hunt.gain.value], [.66, 0, 0]);
assert.equal(ctx.sources.length, 5, 'Two permanent beds plus three looping generated layers');
for (let n = 0; n < 500; n++) audio.update(frame);
assert.equal(ctx.sources.length, 5, 'RAF updates do not accumulate duplicate loops');
audio.update({ ...frame, eventId: 1, eventKind: 'stalker' });
const eventCount = ctx.sources.length;
assert.equal(eventCount, 8, 'Stalker gives two distant knocks and one generated groan');
audio.update({ ...frame, eventId: 1, eventKind: 'stalker' });
assert.equal(ctx.sources.length, eventCount, 'Same event identifier never repeats its cue');
audio.update({ ...frame, directorStage: 'blackout', eventId: 2, eventKind: 'power' });
assert.deepEqual([quiet.gain.value, warning.gain.value, hunt.gain.value], [0, .28, .17]);
assert.equal(ctx.sources.length, eventCount + 3, 'Blackout transition and power event share one breaker cue');
audio.update({ ...frame, directorStage: 'hunt', eventId: 2 });
assert.deepEqual([quiet.gain.value, warning.gain.value, hunt.gain.value], [0, .10, .72]);
const beforeHit = ctx.sources.length;
audio.update({ ...frame, directorStage: 'hunt', eventId: 2, scareId: 1, hp: 2 });
assert.equal(ctx.sources.length, beforeHit + 2, 'HP loss and matching scare trigger one limited impact');
const afterHit = ctx.sources.length;
audio.update({ ...frame, directorStage: 'hunt', eventId: 2, scareId: 1, hp: 2 });
assert.equal(ctx.sources.length, afterHit);
document.hidden = true; listeners.get('visibilitychange')();
assert.equal(ctx.gains[0].gain.value, 0, 'Background tab mutes immediately');
audio.update({ ...frame, eventId: 3, eventKind: 'whispers' });
assert.equal(ctx.sources.length, afterHit, 'No background playback is scheduled');
assert.ok(ctx.sources.slice(2).every(n => n.stops.length > 0), 'All queued cues and loop nodes stopped');
document.hidden = false; audio.setEnabled(false); audio.update({ ...frame, eventId: 4, eventKind: 'stalker' });
assert.equal(ctx.sources.length, afterHit); audio.setEnabled(true); audio.update({ ...frame, eventId: 4, eventKind: 'stalker' });
assert.equal(ctx.sources.length, afterHit + 3, 'Re-enabling resumes only beds, never a stale event');
audio.destroy(); audio.destroy(); assert.equal(ctx.closes, 1); assert.equal(listeners.size, 0); assert.equal(fetchSignal.aborted, true);
await audio.unlock(); assert.equal(contexts.length, 1);
// Late decode completion after destroy must not rebuild buses or reconnect audio.
let releaseDecode;
Context.prototype.decodeAudioData = () => new Promise(resolve => { releaseDecode = resolve; });
const late = createHorrorAudio(); await late.unlock(); await tick(); const lateCtx = contexts[1]; late.destroy();
releaseDecode(new Buffer(1, 45000, 1000)); await tick(); assert.equal(lateCtx.gains.length, 5);
// Asset failure is optional; local footsteps still work, without retry loops.
globalThis.fetch = async () => { throw Error('offline'); };
const offline = createHorrorAudio(); await offline.unlock(); await tick(); const offlineCtx = contexts[2];
offline.update({ ...frame, moving: true }); assert.equal(offlineCtx.sources.length, 3); offline.destroy();
assert.equal(micRequests, 0);
// Directional ambush cues and near pursuit use the existing original score only.
Context.prototype.decodeAudioData = async () => new Buffer(1, 45000, 1000);
globalThis.fetch = async () => ({ ok: true, arrayBuffer: async () => new ArrayBuffer(1) });
const pursuitAudio = createHorrorAudio(); await pursuitAudio.unlock(); await tick(); const pc = contexts.at(-1);
pursuitAudio.update(frame);
const cueCount = () => pc.sources.slice(2).filter(s => !(s.buffer?.duration > 10 && s.buffer?.duration < 20)).length;
const ambush = { ...frame, ambushCueId: 10, ambushPhase: 'windup', enemyPan: -.8 };
pursuitAudio.update(ambush);
assert.equal(cueCount(), 3, 'Windup is one scrape, air intake, and edited original low grunt');
assert.ok(pc.panners.slice(-3).every(n => n.pan.value === -.8), 'Telegraph originates from the enemy direction');
for (let n = 0; n < 100; n++) pursuitAudio.update(ambush);
assert.equal(cueCount(), 3, 'Duplicate windup frames do not repeat cues');
pursuitAudio.update({ ...ambush, ambushPhase: 'rush' });
assert.equal(cueCount(), 14, 'Same cue ID may advance once to three approaching footfalls and collision air');
assert.ok(pc.panners.slice(-11).some(n => Math.abs(n.pan.value) < .5), 'Rush approaches the listener spatially');
pursuitAudio.update({ ...ambush, ambushPhase: 'rush' }); pursuitAudio.update(ambush);
assert.equal(cueCount(), 14, 'Neither rush duplicates nor a repeated windup phase can replay this ID');
const far = { ...ambush, ambushCueId: 11, ambushPhase: undefined };
pursuitAudio.update(far); pursuitAudio.update({ ...far, ambushPhase: 'windup' }); pursuitAudio.update({ ...far, ambushPhase: 'rush' });
assert.equal(cueCount(), 14, 'A far-away ID is consumed even without an audible phase');
pursuitAudio.update(ambush); pursuitAudio.update({ ...ambush, ambushPhase: 'rush' });
assert.equal(cueCount(), 14, 'Switching back to an earlier entity/cue does not replay consumed phases');
pursuitAudio.setEnabled(false);
pursuitAudio.update({ ...ambush, ambushCueId: 12 }); pursuitAudio.update({ ...ambush, ambushCueId: 12, ambushPhase: 'rush' });
pursuitAudio.setEnabled(true); pursuitAudio.update({ ...ambush, ambushCueId: 12, ambushPhase: 'rush' });
assert.equal(cueCount(), 14, 'Disabled cues are not replayed on unmute');
document.hidden = true; listeners.get('visibilitychange')();
// Simulate a browser that delivers no animation frames for the entire hidden period.
document.hidden = false; listeners.get('visibilitychange')();
pursuitAudio.update({ ...ambush, ambushCueId: 13, ambushPhase: 'rush' });
pursuitAudio.update({ ...ambush, ambushCueId: 13, ambushPhase: 'rush' });
assert.equal(cueCount(), 14, 'First visible snapshot cannot replay a hidden ambush');
pc.currentTime = 2; pursuitAudio.update({ ...frame, ambushPhase: 'recover' });
const chase = { ...frame, pursuit: .2, enemyPan: -.5, ambushPhase: 'chase', ambushCueId: 14 };
pc.currentTime = 2.4; pursuitAudio.update(chase); assert.equal(cueCount(), 14);
pc.currentTime = 2.66; pursuitAudio.update(chase); assert.equal(cueCount(), 17, 'Distant pursuit has a sparse, distinct three-part footstep');
const farScuff = pc.filters.at(-1).frequency.value;
pc.currentTime = 2.99; pursuitAudio.update({ ...chase, pursuit: .95, enemyPan: .75 });
assert.equal(cueCount(), 20, 'Near pursuit permits a shorter 330 ms step interval');
assert.ok(pc.filters.at(-1).frequency.value > farScuff, 'Approach increases high-frequency sole detail, not only volume');
assert.ok(pc.panners.slice(-3).every(n => n.pan.value > .7 && n.pan.value < .8));
pc.currentTime = 3.4; pursuitAudio.update({ ...chase, pursuit: .95, enemyPan: .75 });
assert.equal(cueCount(), 25, 'Near pursuit adds shaped breathing and a short original nonverbal exhale');
assert.equal(pc.sources.at(-1).buffer.duration, 45, 'Exhale is an edit of the existing decoded original');
assert.ok(pc.sources.at(-1).playbackRate.value > 1);
for (let n = 0; n < 100; n++) pursuitAudio.update({ ...chase, pursuit: .95, enemyPan: .75 });
assert.equal(cueCount(), 25, 'Pursuit does not queue extra steps or breaths on duplicate animation frames');
assert.equal(pc.gains[0].gain.value, .42); assert.equal(pc.nodes[0].threshold.value, -12, 'Existing headroom and limiter preserved');
pursuitAudio.update({ ...chase, pursuit: NaN, enemyPan: Infinity });
assert.ok(pc.panners.every(n => Number.isFinite(n.pan.value) && Math.abs(n.pan.value) <= 1));
pursuitAudio.destroy();
assert.equal(pc.closes, 1); assert.equal(listeners.size, 0); assert.ok(pc.sources.every(n => n.stops.length > 0));
assert.equal(micRequests, 0);
console.log('audio: layers, event edges, ambush direction/deduplication, pursuit cadence/breath, distant/hidden cue suppression, limiter, no mic, cleanup, and offline Foley passed');
