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
  state = 'suspended'; sampleRate = 1000; currentTime = 0; destination = new Node(); sources = []; gains = []; nodes = []; closes = 0;
  constructor() { contexts.push(this); }
  createGain() { const n = new Node(); n.gain = new Param(); this.gains.push(n); return n; }
  createBiquadFilter() { const n = new Node(); n.frequency = new Param(); n.Q = new Param(); return n; }
  createStereoPanner() { const n = new Node(); n.pan = new Param(); return n; }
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
console.log('audio: generated layers, smooth stage mix, event edges, no autoplay/mic, background mute, cleanup, late decode, and offline Foley passed');
