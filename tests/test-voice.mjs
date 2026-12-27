import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { createRoomVoice, decodeVoicePacket, encodeVoicePacket, VOICE_PACKET_BYTES } from '../lib/voice.ts';

// PCM transport is endian-independent and rejects malformed or oversized frames.
const raw = new ArrayBuffer(VOICE_PACKET_BYTES);
const data = new DataView(raw);
const values = [-32768, -16384, -1, 0, 1, 16384, 32767];
for (let i = 0; i < 1600; i++) data.setInt16(i * 2, values[i % values.length], true);
const encoded = encodeVoicePacket(raw);
assert.equal(encoded.length, 4268);
const decoded = decodeVoicePacket(encoded);
for (let i = 0; i < 1600; i++) assert.equal(decoded[i], values[i % values.length] / 32768);
for (const bad of ['', ' ', encoded.slice(1), encoded + 'A', '!'.repeat(4268), 'A'.repeat(4268)]) {
  assert.throws(() => decodeVoicePacket(bad));
}
assert.throws(() => encodeVoicePacket(new ArrayBuffer(3198)));

// Run the real worklet in an isolated render-thread harness. Observe only its
// output messages, not implementation counters, across 128-sample boundaries.
const workletSource = await readFile(new URL('../public/voice-worklet.js', import.meta.url), 'utf8');
function capture(rate) {
  const messages = [];
  let Processor;
  vm.runInNewContext(workletSource, {
    sampleRate: rate, Float32Array, ArrayBuffer, DataView, Math,
    AudioWorkletProcessor: class { constructor() { this.port = { postMessage: value => messages.push(value), onmessage: null }; } },
    registerProcessor: (name, constructor) => { assert.equal(name, 'room-voice-capture'); Processor = constructor; },
  });
  const instance = new Processor();
  const output = new Float32Array(128).fill(1);
  function feed(count, waveform = () => 0.25, stereo = false) {
    for (let offset = 0; offset < count; offset += 128) {
      const samples = new Float32Array(Math.min(128, count - offset));
      for (let i = 0; i < samples.length; i++) samples[i] = waveform(offset + i);
      const input = stereo ? [samples, samples] : [samples];
      assert.equal(instance.process([input], [[output]]), true);
      assert.equal(output.some(value => value !== 0), false, 'capture must never monitor local audio');
    }
  }
  return { instance, messages, feed, packets: () => messages.filter(message => message.type === 'pcm') };
}
for (const rate of [44100, 48000]) {
  const recording = capture(rate);
  recording.feed(rate * 60);
  assert.equal(recording.packets().length, 600, rate + ' Hz must remain exactly 10 packets/sec for 60 seconds');
  for (const packet of recording.packets()) {
    assert.equal(packet.pcm.byteLength, 3200);
    const sample = new DataView(packet.pcm).getInt16(0, true);
    assert.ok(Math.abs(sample - 8192) <= 1);
  }
  const tone = capture(rate);
  tone.feed(rate, index => 0.2 * Math.sin(2 * Math.PI * 1000 * index / rate), true);
  const samples = tone.packets().flatMap(packet => [...decodeVoicePacket(encodeVoicePacket(packet.pcm))]);
  let crossings = 0;
  for (let i = 1; i < samples.length; i++) if (samples[i - 1] < 0 && samples[i] >= 0) crossings++;
  assert.ok(Math.abs(crossings - 1000) <= 2, 'resampling must preserve speech-band frequency');
}
const gate = capture(48000);
gate.feed(48000, () => 0);
assert.equal(gate.packets().length, 3, 'only warmup frames cross a silent gate');
const before = gate.packets().length;
gate.feed(4800, () => 0.006);
assert.equal(gate.packets().length - before, 2, 'quiet speech includes its 100 ms pre-roll');
assert.equal(gate.messages.filter(value => value.type === 'speaking').at(-1).speaking, true);
gate.feed(4800 * 4, () => 0);
assert.equal(gate.messages.filter(value => value.type === 'speaking').at(-1).speaking, false);
gate.instance.port.onmessage({ data: { type: 'stop' } });
assert.equal(gate.instance.process([[new Float32Array(128)]], [[new Float32Array(128)]]), false);

// Browser mocks exercise actual lifecycle promises without recording a person.
const listeners = new Map();
const fakeDocument = {
  hidden: false,
  addEventListener: (name, fn) => listeners.set(name, fn),
  removeEventListener: (name, fn) => { if (listeners.get(name) === fn) listeners.delete(name); },
};
const parameter = () => ({ value: 0, setValueAtTime(value) { this.value = value; } });
class Node {
  constructor() { this.gain = parameter(); this.frequency = parameter(); this.Q = parameter(); this.disconnected = false; }
  connect(node) { return node; }
  disconnect() { this.disconnected = true; }
}
const contexts = [];
let moduleHook = null;
let resumeHook = null;
class FakeContext {
  constructor() {
    this.state = 'suspended'; this.currentTime = 0; this.destination = new Node(); this.sources = []; this.closes = 0;
    this.audioWorklet = { addModule: async url => { assert.equal(url, '/voice-worklet.js?v=1'); if (moduleHook) await moduleHook(); } };
    contexts.push(this);
  }
  async resume() { if (resumeHook) await resumeHook(); if (this.state !== 'closed') this.state = 'running'; }
  async close() { this.state = 'closed'; this.closes++; }
  createGain() { return new Node(); }
  createDynamicsCompressor() {
    const node = new Node();
    for (const key of ['threshold', 'knee', 'ratio', 'attack', 'release']) node[key] = parameter();
    return node;
  }
  createMediaStreamSource() { return new Node(); }
  createBiquadFilter() { return new Node(); }
  createBuffer(channels, count, rate) { return { duration: count / rate, getChannelData: () => new Float32Array(count) }; }
  createBufferSource() {
    const node = new Node();
    node.start = time => { node.startAt = time; };
    node.stop = () => { node.stopped = true; };
    this.sources.push(node);
    return node;
  }
}
class FakeWorklet extends Node {
  constructor() { super(); this.port = { onmessage: null, postMessage() {}, close() {} }; }
}
Object.defineProperty(globalThis, 'window', { configurable: true, value: { AudioContext: FakeContext, isSecureContext: true } });
Object.defineProperty(globalThis, 'document', { configurable: true, value: fakeDocument });
Object.defineProperty(globalThis, 'AudioWorkletNode', { configurable: true, value: FakeWorklet });
let mediaCalls = 0;
let getMedia;
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { mediaDevices: { getUserMedia: constraints => {
  mediaCalls++; assert.equal(constraints.audio.echoCancellation, true); assert.equal(constraints.video, false); return getMedia();
} } } });
function mediaStream() {
  const track = { stops: 0, onended: null, stop() { this.stops++; } };
  return { track, getTracks: () => [track], getAudioTracks: () => [track] };
}
function voiceHarness() {
  const errors = [], microphone = [], speech = [];
  const voice = createRoomVoice({ onPacket() {}, onError: value => errors.push(value), onMicrophone: value => microphone.push(value), onSpeaking: value => speech.push(value) });
  return { voice, errors, microphone, speech };
}
for (const interrupt of ['disable', 'stop']) {
  const { voice, errors, microphone } = voiceHarness();
  const baseline = mediaCalls;
  await voice.startListening();
  assert.equal(mediaCalls, baseline, 'listening must not request microphone permission');
  let resolveMedia;
  getMedia = () => new Promise(resolve => { resolveMedia = resolve; });
  const enabling = voice.setMicrophone(true);
  assert.equal(mediaCalls, baseline + 1);
  const rejected = assert.rejects(enabling, error => error.name === 'AbortError');
  if (interrupt === 'stop') voice.stop(); else await voice.setMicrophone(false);
  const delayed = mediaStream(); resolveMedia(delayed);
  await rejected;
  assert.equal(delayed.track.stops, 1, 'a late permission grant must immediately release the microphone');
  assert.equal(voice.isMicrophoneEnabled(), false);
  assert.equal(microphone.at(-1), false);
  assert.equal(microphone.includes(true), false);
  assert.equal(errors.length, 0, 'intentional cancellation is not an error notice');
  voice.stop(); voice.stop();
  assert.equal(contexts.at(-1).closes, 1);
}
// Permission can arrive first: muting must release it even while another
// prerequisite remains pending, not merely when all setup eventually finishes.
for (const blocked of ['module', 'resume']) {
  const { voice, microphone } = voiceHarness();
  await voice.startListening();
  const earlyStream = mediaStream(); getMedia = async () => earlyStream;
  let finish;
  const pause = () => new Promise(resolve => { finish = resolve; });
  if (blocked === 'module') moduleHook = pause;
  else { resumeHook = pause; contexts.at(-1).state = 'suspended'; }
  const enabling = voice.setMicrophone(true);
  const rejected = assert.rejects(enabling, error => error.name === 'AbortError');
  await Promise.resolve(); await Promise.resolve();
  await voice.setMicrophone(false);
  assert.equal(earlyStream.track.stops, 1, 'an acquired microphone must stop before pending setup settles');
  assert.equal(microphone.at(-1), false);
  finish(); moduleHook = null; resumeHook = null;
  await rejected;
  assert.equal(earlyStream.track.stops, 1);
  voice.stop();
}
const active = voiceHarness();
const media = mediaStream(); getMedia = async () => media;
await active.voice.setMicrophone(true);
assert.equal(active.voice.isMicrophoneEnabled(), true);
assert.equal(active.microphone.at(-1), true);
const callsBeforeHidden = mediaCalls;
fakeDocument.hidden = true; listeners.get('visibilitychange')();
assert.equal(active.voice.isMicrophoneEnabled(), false);
assert.equal(active.microphone.at(-1), false);
assert.equal(media.track.stops, 1);
assert.match(active.errors.at(-1), /后台/);
fakeDocument.hidden = false; listeners.get('visibilitychange')();
assert.equal(mediaCalls, callsBeforeHidden, 'returning to a tab must never reopen the microphone');

const playback = contexts.at(-1);
for (let i = 0; i < 20; i++) active.voice.play('remote-player', encoded);
const pending = playback.sources.filter(source => !source.stopped);
assert.ok(pending.length > 0 && pending.length <= 4);
assert.ok(Math.max(...pending.map(source => source.startAt + source.buffer.duration)) - playback.currentTime <= 0.4 + 1e-9);
active.voice.setDeafened(true);
assert.equal(playback.sources.some(source => !source.stopped), false);
const sourceCount = playback.sources.length;
active.voice.play('remote-player', encoded);
assert.equal(playback.sources.length, sourceCount, 'deafened voice must not queue audio');
active.voice.stop();
assert.equal(listeners.has('visibilitychange'), false);
console.log('PASS: PCM16 codec, 60-second 44.1/48 kHz resampling, speech pre-roll/gate, no local monitoring, microphone cancellation, background privacy, bounded playback and cleanup.');
