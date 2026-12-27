// Procedural environmental effects only: electrical static, footsteps and heartbeat.
export type AudioFrame = { moving: boolean; sprinting: boolean; danger: number; hp: number; playing: boolean };
export function createHorrorAudio() {
  let ctx: AudioContext | null = null;
  let master: GainNode | null = null;
  let ambience: GainNode | null = null;
  let noise: AudioBuffer | null = null;
  let enabled = true, disposed = false, lastStep = 0, lastBeat = 0, previousHp = 3;
  function staticBurst(gain: number, duration: number, frequency: number) {
    if (!ctx || !master || !noise || !enabled || ctx.state !== 'running') return;
    const source = ctx.createBufferSource(); source.buffer = noise;
    const filter = ctx.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = frequency;
    const envelope = ctx.createGain(); const t = ctx.currentTime;
    envelope.gain.setValueAtTime(0, t); envelope.gain.linearRampToValueAtTime(gain, t + 0.008);
    envelope.gain.exponentialRampToValueAtTime(0.001, t + duration);
    source.connect(filter).connect(envelope).connect(master);
    source.start(t, Math.random() * 0.5, duration); source.onended = () => { source.disconnect(); filter.disconnect(); envelope.disconnect(); };
  }
  async function unlock() {
    if (disposed) return;
    try {
      if (!ctx) {
        const AudioCtor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtor) return;
        ctx = new AudioCtor(); master = ctx.createGain(); master.gain.value = enabled ? 0.17 : 0;
        const limiter = ctx.createDynamicsCompressor(); limiter.threshold.value = -16; limiter.ratio.value = 6;
        master.connect(limiter).connect(ctx.destination);
        noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
        const samples = noise.getChannelData(0); let smoothed = 0;
        for (let i = 0; i < samples.length; i++) { smoothed = (smoothed + (Math.random() * 2 - 1) * 0.035) / 1.035; samples[i] = smoothed * 3; }
        const hiss = ctx.createBufferSource(); hiss.buffer = noise; hiss.loop = true;
        const filter = ctx.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = 700;
        ambience = ctx.createGain(); ambience.gain.value = 0;
        hiss.connect(filter).connect(ambience).connect(master); hiss.start();
      }
      if (ctx.state === 'suspended') await ctx.resume();
    } catch { /* Sound is optional on browsers that block audio. */ }
  }
  function setEnabled(value: boolean) { enabled = value; if (ctx && master) master.gain.setTargetAtTime(enabled ? 0.17 : 0, ctx.currentTime, 0.08); }
  function update(frame: AudioFrame) {
    if (!ctx || !master || !ambience || disposed) return;
    const now = performance.now(); const audible = frame.playing && !document.hidden;
    ambience.gain.setTargetAtTime(audible ? 0.06 : 0, ctx.currentTime, 0.15);
    if (!enabled || !audible) { previousHp = frame.hp; return; }
    if (frame.moving && now - lastStep > (frame.sprinting ? 290 : 470)) { staticBurst(0.65, 0.16, 450); lastStep = now; }
    if (frame.danger > 0.12 && now - lastBeat > 1150 - Math.min(1, frame.danger) * 600) {
      staticBurst(0.9, 0.19, 130); lastBeat = now;
    }
    if (frame.hp < previousHp) staticBurst(1.2, 0.45, 1100);
    previousHp = frame.hp;
  }
  function destroy() { disposed = true; void ctx?.close().catch(() => {}); ctx = null; master = null; }
  return { unlock, setEnabled, update, destroy };
}
