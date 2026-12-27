export type DirectorStage = 'quiet' | 'warning' | 'blackout' | 'hunt' | 'recovery';
export type AudioFrame = {
  moving: boolean; sprinting: boolean; danger: number; hp: number; playing: boolean;
  directorStage?: DirectorStage; eventId?: number; eventKind?: 'power' | 'whispers' | 'stalker'; scareId?: number;
  pursuit?: number; enemyPan?: number; ambushCueId?: number; ambushPhase?: 'stalk' | 'windup' | 'rush' | 'chase' | 'recover';
};
type LayerName = 'quiet' | 'warning' | 'hunt';
type Layer = { buffer: AudioBuffer; gain: GainNode; nextAt: number; sources: Map<AudioBufferSourceNode, GainNode> };
const MIX: Record<DirectorStage, Record<LayerName, number>> = {
  quiet: { quiet: .66, warning: 0, hunt: 0 }, warning: { quiet: .20, warning: .62, hunt: 0 },
  blackout: { quiet: 0, warning: .28, hunt: .17 }, hunt: { quiet: 0, warning: .10, hunt: .72 }, recovery: { quiet: .53, warning: .09, hunt: 0 },
};
/** Generated original ambience and immediate Foley, independent of room voice. Never accesses microphones. */
export function createHorrorAudio() {
  let ctx: AudioContext | null = null, master: GainNode | null = null, music: GainNode | null = null, fx: GainNode | null = null;
  let ambience: GainNode | null = null, humGain: GainNode | null = null, noise: AudioBuffer | null = null, score: AudioBuffer | null = null;
  let enabled = true, disposed = false, playing = false, lastStep = -1, lastBeat = -1, nextKnock = 0, previousHp = 3;
  let lastStage: DirectorStage | null = null, lastEventId = 0, lastScareId = 0;
  let suppressNextCueFrame = false;
  const consumedAmbushCues = new Map<number, number>();
  let lastEnemyStep = -1, lastEnemyBreath = -1, enemyFoot = 1;
  let scoreRequest: Promise<void> | null = null, fetchController: AbortController | null = null;
  const layers = new Map<LayerName, Layer>(), permanent: AudioNode[] = [], beds: AudioScheduledSourceNode[] = [];
  const transients = new Map<AudioScheduledSourceNode, AudioNode[]>();
  const audible = () => enabled && playing && !disposed && !document.hidden && ctx?.state === 'running';
  function consumeAmbush(id: number, phases: number) {
    consumedAmbushCues.set(id, (consumedAmbushCues.get(id) ?? 0) | phases);
    if (consumedAmbushCues.size > 128) consumedAmbushCues.delete(consumedAmbushCues.keys().next().value!);
  }
  function stopTransients() {
    for (const [source, nodes] of transients) { try { source.stop(); } catch {} source.disconnect(); nodes.forEach(n => n.disconnect()); }
    transients.clear();
  }
  function stopLoops() {
    for (const layer of layers.values()) {
      for (const [source, envelope] of layer.sources) { try { source.stop(); } catch {} source.disconnect(); envelope.disconnect(); }
      layer.sources.clear(); layer.nextAt = 0;
    }
  }
  function finishRouting(source: AudioScheduledSourceNode, nodes: AudioNode[], output: AudioNode, pan = 0) {
    const panner = ctx!.createStereoPanner(); panner.pan.value = Math.max(-1, Math.min(1, pan)); output.connect(panner).connect(fx!);
    nodes.push(panner); transients.set(source, nodes);
    source.onended = () => { source.disconnect(); nodes.forEach(n => n.disconnect()); transients.delete(source); };
  }
  function burst(gain: number, duration: number, frequency: number, delay = 0, pan = 0, bandpass = false) {
    if (!ctx || !noise || !fx || !audible()) return;
    const source = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), env = ctx.createGain(), t = ctx.currentTime + delay;
    source.buffer = noise; filter.type = bandpass ? 'bandpass' : 'lowpass'; filter.frequency.value = frequency; filter.Q.value = .7;
    env.gain.setValueAtTime(.0001, t); env.gain.linearRampToValueAtTime(Math.min(gain, 1.1), t + .008); env.gain.exponentialRampToValueAtTime(.0001, t + duration);
    source.connect(filter).connect(env); finishRouting(source, [filter, env], env, pan); source.start(t, Math.random() * .5, duration);
  }
  function thump(strength: number, delay = 0, pan = 0) {
    if (!ctx || !fx || !audible()) return;
    const source = ctx.createOscillator(), env = ctx.createGain(), t = ctx.currentTime + delay;
    source.type = 'sine'; source.frequency.setValueAtTime(72, t); source.frequency.exponentialRampToValueAtTime(43, t + .19);
    env.gain.setValueAtTime(.0001, t); env.gain.linearRampToValueAtTime(Math.min(.32, strength), t + .012); env.gain.exponentialRampToValueAtTime(.0001, t + .24);
    source.connect(env); finishRouting(source, [env], env, pan); source.start(t); source.stop(t + .25);
  }
  function knock() { const pan = (Math.random() < .5 ? -1 : 1) * .7; burst(.40, .17, 350, 0, pan); burst(.25, .14, 410, .37, pan); }
  function groan(strength: number, pan = 0, delay = 0, seconds = 3.1, rate = .9) {
    if (!ctx || !score || !fx || !audible()) return;
    const source = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), env = ctx.createGain(), t = ctx.currentTime + delay, duration = seconds / rate;
    source.buffer = score; source.playbackRate.value = rate; filter.type = 'lowpass'; filter.frequency.value = 1300;
    env.gain.setValueAtTime(.0001, t); env.gain.linearRampToValueAtTime(strength, t + Math.min(.35, duration * .22));
    env.gain.setValueAtTime(strength, t + duration - Math.min(.7, duration * .33)); env.gain.linearRampToValueAtTime(0, t + duration);
    source.connect(filter).connect(env); finishRouting(source, [filter, env], env, pan); source.start(t, 34, seconds);
  }
  // Shaped, aperiodic air and friction, not a pitched musical layer.
  function air(pan: number, intensity: number, scrape = false, delay = 0) {
    if (!ctx || !noise || !fx || !audible()) return;
    const source = ctx.createBufferSource(), filter = ctx.createBiquadFilter(), env = ctx.createGain(), t = ctx.currentTime + delay;
    const duration = scrape ? .44 : .66 - intensity * .18;
    source.buffer = noise; filter.type = 'bandpass'; filter.Q.value = scrape ? 1.8 : .55;
    filter.frequency.setValueAtTime(scrape ? 1900 : 420 + intensity * 230, t);
    filter.frequency.exponentialRampToValueAtTime(scrape ? 540 : 1200 + intensity * 950, t + duration * .7);
    env.gain.setValueAtTime(.0001, t); env.gain.linearRampToValueAtTime(scrape ? .62 : .28 + intensity * .28, t + (scrape ? .035 : duration * .45));
    env.gain.exponentialRampToValueAtTime(.0001, t + duration);
    source.connect(filter).connect(env); finishRouting(source, [filter, env], env, pan); source.start(t, .3, duration);
  }
  function enemyStep(intensity: number, pan: number, delay = 0) {
    // More distinct sole scuff and shorter intervals as the pursuer closes in.
    const side = Math.max(-1, Math.min(1, pan + enemyFoot * .035)); enemyFoot *= -1;
    thump(.065 + intensity * .085, delay, side);
    burst(.20 + intensity * .25, .18 - intensity * .04, 300 + intensity * 650, delay + .018, side);
    burst(.09 + intensity * .15, .13, 850 + intensity * 850, delay + .075, side, true);
  }
  function windup(pan: number) { air(pan, .6, true); air(pan, .65, false, .13); groan(.27, pan, .16, 1.0, 1.08); }
  function rush(pan: number) {
    enemyStep(.40, pan); enemyStep(.67, pan * .86, .17); enemyStep(.92, pan * .65, .31);
    burst(.58, .28, 650, .43, pan * .5); air(pan * .55, .9, false, .30);
  }
  function breaker() { burst(.8, .09, 2400); burst(.4, .21, 600, .09); thump(.14); }
  function schedule(layer: Layer) {
    if (!ctx) return;
    const now = ctx.currentTime, overlap = .8; if (layer.nextAt < now) layer.nextAt = now + .01;
    let count = 0;
    while (layer.nextAt < now + .5 && count++ < 2) {
      const source = ctx.createBufferSource(), env = ctx.createGain(), start = layer.nextAt, end = start + layer.buffer.duration;
      source.buffer = layer.buffer; env.gain.setValueAtTime(0, start); env.gain.linearRampToValueAtTime(1, start + overlap);
      env.gain.setValueAtTime(1, end - overlap); env.gain.linearRampToValueAtTime(0, end);
      source.connect(env).connect(layer.gain); layer.sources.set(source, env);
      source.onended = () => { source.disconnect(); env.disconnect(); layer.sources.delete(source); };
      source.start(start); layer.nextAt = end - overlap;
    }
  }
  function loadScore(audio: AudioContext) {
    if (scoreRequest) return scoreRequest;
    fetchController = new AbortController();
    scoreRequest = (async () => {
      try {
        const response = await fetch('/audio/dorm404-director-v1.mp3', { cache: 'force-cache', signal: fetchController!.signal });
        if (!response.ok) return;
        const decoded = await audio.decodeAudioData(await response.arrayBuffer());
        if (disposed || ctx !== audio || decoded.duration < 44.2) return;
        score = decoded;
        const slices: Array<[LayerName, number, number]> = [['quiet', .25, 14.75], ['warning', 15.25, 29.75], ['hunt', 30.25, 44.10]];
        for (const [name, start, end] of slices) {
          const begin = Math.round(start * decoded.sampleRate), length = Math.round((end - start) * decoded.sampleRate);
          const buffer = audio.createBuffer(decoded.numberOfChannels, length, decoded.sampleRate);
          for (let c = 0; c < decoded.numberOfChannels; c++) buffer.getChannelData(c).set(decoded.getChannelData(c).subarray(begin, begin + length));
          const gain = audio.createGain(); gain.gain.value = 0; gain.connect(music!); layers.set(name, { buffer, gain, nextAt: 0, sources: new Map() });
        }
      } catch { /* Optional score failure leaves local Foley working. */ }
    })();
    return scoreRequest;
  }
  async function unlock() {
    if (disposed) return;
    try {
      if (!ctx) {
        const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext; if (!Ctor) return;
        ctx = new Ctor({ latencyHint: 'interactive' }); master = ctx.createGain(); master.gain.value = 0;
        const limiter = ctx.createDynamicsCompressor(); limiter.threshold.value = -12; limiter.knee.value = 4; limiter.ratio.value = 12; limiter.attack.value = .003; limiter.release.value = .18;
        master.connect(limiter).connect(ctx.destination); music = ctx.createGain(); music.gain.value = .72; music.connect(master); fx = ctx.createGain(); fx.gain.value = .72; fx.connect(master);
        noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate); const samples = noise.getChannelData(0); let smoothed = 0;
        for (let i = 0; i < samples.length; i++) { smoothed = (smoothed + (Math.random() * 2 - 1) * .035) / 1.035; samples[i] = smoothed * 3; }
        const hiss = ctx.createBufferSource(), filter = ctx.createBiquadFilter(); hiss.buffer = noise; hiss.loop = true; filter.type = 'lowpass'; filter.frequency.value = 700;
        ambience = ctx.createGain(); ambience.gain.value = 0; hiss.connect(filter).connect(ambience).connect(fx); hiss.start();
        const hum = ctx.createOscillator(); hum.type = 'sine'; hum.frequency.value = 100; humGain = ctx.createGain(); humGain.gain.value = 0; hum.connect(humGain).connect(fx); hum.start();
        permanent.push(master, limiter, music, fx, filter, ambience, humGain); beds.push(hiss, hum);
      }
      if (ctx.state !== 'running') await ctx.resume();
      if (!disposed && ctx) void loadScore(ctx);
    } catch { /* Browsers may require a later user gesture. */ }
  }
  function setEnabled(value: boolean) {
    if (value !== enabled) suppressNextCueFrame = true;
    enabled = value; if (ctx && master) master.gain.setTargetAtTime(audible() ? .42 : 0, ctx.currentTime, .08);
    if (!value) { stopLoops(); stopTransients(); }
  }
  function update(frame: AudioFrame) {
    playing = frame.playing; const stage = frame.directorStage ?? (frame.danger > .65 ? 'hunt' : frame.danger > .2 ? 'warning' : 'quiet');
    const changed = lastStage !== null && stage !== lastStage, event = (frame.eventId ?? 0) > 0 && frame.eventId !== lastEventId;
    const scare = (frame.scareId ?? 0) > 0 && frame.scareId !== lastScareId, hit = frame.hp < previousHp;
    const cueId = frame.ambushCueId ?? 0, phase = frame.ambushPhase;
    // A distant entity still supplies its ID but intentionally omits its phase.
    // Consume both cue phases so entering its audible radius never replays them.
    if (cueId > 0 && phase === undefined) consumeAmbush(cueId, 3);
    const consumed = consumedAmbushCues.get(cueId) ?? 0;
    const windupCue = cueId > 0 && phase === 'windup' && !(consumed & 1);
    const rushCue = cueId > 0 && phase === 'rush' && !(consumed & 2);
    if (windupCue) consumeAmbush(cueId, 1);
    if (rushCue) consumeAmbush(cueId, 2);
    const allowCues = !suppressNextCueFrame; suppressNextCueFrame = false;
    const pursuit = Number.isFinite(frame.pursuit) ? Math.max(0, Math.min(1, frame.pursuit!)) : 0;
    const enemyPan = Number.isFinite(frame.enemyPan) ? Math.max(-1, Math.min(1, frame.enemyPan!)) : 0;
    lastStage = stage; lastEventId = frame.eventId ?? 0; lastScareId = frame.scareId ?? 0; previousHp = frame.hp;
    if (!frame.playing) { lastStage = null; lastEventId = 0; lastScareId = 0; consumedAmbushCues.clear(); nextKnock = 0; }
    if (!ctx || !master || !ambience || !humGain || disposed) return;
    const t = ctx.currentTime; master.gain.setTargetAtTime(audible() ? .42 : 0, t, .1);
    if (!audible()) { lastEnemyStep = lastEnemyBreath = t; stopLoops(); stopTransients(); return; }
    music?.gain.setTargetAtTime(.72 * (1 - pursuit * .18), t, .2);
    ambience.gain.setTargetAtTime(stage === 'blackout' ? .008 : stage === 'hunt' ? .035 : .07, t, .18);
    humGain.gain.setTargetAtTime(stage === 'blackout' ? 0 : stage === 'warning' ? .017 : .009, t, .12);
    for (const [name, layer] of layers) { layer.gain.gain.setTargetAtTime(MIX[stage][name], t, stage === 'blackout' ? .18 : .32); schedule(layer); }
    if (changed && allowCues) {
      if (stage === 'blackout') breaker(); else if (stage === 'warning') groan(.20, -.25); else if (stage === 'hunt') thump(.18); else if (stage === 'recovery') burst(.22, .3, 650);
    }
    if (event && allowCues) {
      if (frame.eventKind === 'power' && !(changed && stage === 'blackout')) breaker();
      else if (frame.eventKind === 'whispers') groan(.40, Math.random() < .5 ? -.7 : .7);
      else if (frame.eventKind === 'stalker') { knock(); groan(.28, .5, .65); }
    }
    if (allowCues && windupCue) { windup(enemyPan); lastEnemyBreath = t; }
    if (allowCues && rushCue) { rush(enemyPan); lastEnemyStep = t + .55; lastEnemyBreath = t; }
    if (allowCues && (hit || scare)) { burst(1.05, .32, 1750, 0, 0, true); thump(.28); }
    const pursuing = pursuit > .04 && phase !== 'windup' && phase !== 'stalk' && phase !== 'recover';
    if (pursuing) {
      if (t - lastEnemyStep > .72 - pursuit * .43) { enemyStep(pursuit, enemyPan); lastEnemyStep = t; }
      if (t - lastEnemyBreath > 2.2 - pursuit * .9) {
        air(enemyPan, pursuit);
        if (pursuit > .45) groan(.18 + pursuit * .12, enemyPan, .08, .85, 1.05 + pursuit * .12);
        lastEnemyBreath = t;
      }
    } else { lastEnemyStep = lastEnemyBreath = t; }
    if (frame.moving && t - lastStep > (frame.sprinting ? .29 : .47)) { burst(.65, .16, 450); lastStep = t; }
    const danger = Math.max(0, Math.min(1, frame.danger));
    if ((danger > .12 || stage === 'hunt') && t - lastBeat > 1.15 - Math.max(danger, stage === 'hunt' ? .7 : 0) * .6) { thump(.12 + danger * .07); thump(.065, .22); lastBeat = t; }
    if (!nextKnock) nextKnock = t + 12;
    if (t > nextKnock && (stage === 'quiet' || stage === 'warning')) { knock(); nextKnock = t + 14 + Math.random() * 15; }
  }
  function onVisibilityChange() {
    // RAF may not run while hidden: returning must consume the latest snapshot silently.
    suppressNextCueFrame = true;
    if (!document.hidden || !ctx || !master) return;
    master.gain.cancelScheduledValues(ctx.currentTime); master.gain.setValueAtTime(0, ctx.currentTime); stopLoops(); stopTransients();
  }
  document.addEventListener('visibilitychange', onVisibilityChange);
  function destroy() {
    if (disposed) return; disposed = true; fetchController?.abort(); document.removeEventListener('visibilitychange', onVisibilityChange); stopLoops(); stopTransients(); consumedAmbushCues.clear();
    for (const layer of layers.values()) layer.gain.disconnect(); layers.clear();
    for (const source of beds) { try { source.stop(); } catch {} source.disconnect(); } permanent.forEach(node => node.disconnect()); beds.length = permanent.length = 0;
    void ctx?.close().catch(() => {}); ctx = null; master = music = fx = ambience = humGain = null; noise = score = null;
  }
  return { unlock, setEnabled, update, destroy };
}
