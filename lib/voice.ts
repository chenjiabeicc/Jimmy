/** Browser voice only: mono PCM16-LE, 16 kHz, independent 100 ms packets. */
export const VOICE_SAMPLE_RATE = 16000;
export const VOICE_PACKET_SAMPLES = 1600;
export const VOICE_PACKET_BYTES = VOICE_PACKET_SAMPLES * 2;
const PACKET_BASE64_LENGTH = Math.ceil(VOICE_PACKET_BYTES / 3) * 4;
const PACKET_DURATION = VOICE_PACKET_SAMPLES / VOICE_SAMPLE_RATE;

export type RoomVoiceOptions = {
  onPacket: (audioBase64: string, seq: number) => void;
  /** Local speech activity, including the short end-of-speech hangover. */
  onSpeaking: (speaking: boolean) => void;
  onError: (message: string) => void;
  /** The actual microphone state; also fires when the page/device interrupts it. */
  onMicrophone?: (enabled: boolean) => void;
};

export function encodeVoicePacket(pcm: ArrayBuffer): string {
  if (pcm.byteLength !== VOICE_PACKET_BYTES) throw new Error('Invalid voice packet size');
  const bytes = new Uint8Array(pcm);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

export function decodeVoicePacket(encoded: string): Float32Array {
  if (typeof encoded !== 'string' || encoded.length !== PACKET_BASE64_LENGTH || !/^[A-Za-z0-9+/]+=$/.test(encoded)) {
    throw new Error('Invalid voice packet');
  }
  const binary = atob(encoded);
  if (binary.length !== VOICE_PACKET_BYTES) throw new Error('Invalid voice packet size');
  const pcm = new DataView(new ArrayBuffer(VOICE_PACKET_BYTES));
  for (let i = 0; i < binary.length; i++) pcm.setUint8(i, binary.charCodeAt(i));
  const samples = new Float32Array(VOICE_PACKET_SAMPLES);
  for (let i = 0; i < samples.length; i++) samples[i] = pcm.getInt16(i * 2, true) / 32768;
  return samples;
}

type PlaybackChannel = {
  nextAt: number;
  heardAt: number;
  gain: GainNode;
  sources: Set<AudioBufferSourceNode>;
};

function cancelled(): Error {
  const error = new Error('语音操作已取消。');
  error.name = 'AbortError';
  return error;
}

function microphoneMessage(error: unknown): string {
  const name = error instanceof Error ? error.name : '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
    return '麦克风权限未开启，请在浏览器设置中允许后重试。';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') return '没有找到麦克风，请连接麦克风后重试。';
  if (name === 'NotReadableError' || name === 'TrackStartError') return '麦克风正被其他应用占用，或设备暂时不可用。';
  if (name === 'OverconstrainedError') return '当前麦克风无法使用，请换一个输入设备后重试。';
  if (error instanceof Error && error.message.startsWith('语音：')) return error.message.slice(3);
  return '麦克风暂时无法启动，请再次点击麦克风重试。';
}

/**
 * Call startListening() from a click/tap before playing received packets.
 * Only setMicrophone(true) requests microphone permission. Intentional cancellation
 * rejects with AbortError without onError; onMicrophone is the source of truth.
 * stop() is final and idempotent: create a new instance for another room.
 */
export function createRoomVoice(options: RoomVoiceOptions) {
  let context: AudioContext | null = null;
  let master: GainNode | null = null;
  let limiter: DynamicsCompressorNode | null = null;
  let workletReady: Promise<void> | null = null;
  let startPromise: Promise<void> | null = null;
  let stream: MediaStream | null = null;
  let captureNodes: AudioNode[] = [];
  let processor: AudioWorkletNode | null = null;
  let wantedMicrophone = false;
  let microphoneEnabled = false;
  let speaking = false;
  let deafened = false;
  let disposed = false;
  let revision = 0;
  let sequence = 0;
  const channels = new Map<string, PlaybackChannel>();
  const releasedTracks = new WeakSet<MediaStreamTrack>();

  const setSpeaking = (value: boolean) => {
    if (value === speaking) return;
    speaking = value;
    options.onSpeaking(value);
  };

  const setMicrophoneState = (value: boolean) => {
    microphoneEnabled = value;
    options.onMicrophone?.(value);
  };

  function stopTracks(value: MediaStream | null) {
    value?.getTracks().forEach(track => {
      if (releasedTracks.has(track)) return;
      releasedTracks.add(track);
      track.onended = null;
      track.stop();
    });
  }

  function releaseCapture() {
    if (processor) {
      processor.onprocessorerror = null;
      processor.port.onmessage = null;
      try { processor.port.postMessage({ type: 'stop' }); processor.port.close(); } catch { /* Already closed. */ }
    }
    captureNodes.forEach(node => { try { node.disconnect(); } catch { /* Already disconnected. */ } });
    captureNodes = [];
    processor = null;
    stopTracks(stream);
    stream = null;
    setSpeaking(false);
    setMicrophoneState(false);
  }

  function disableMicrophone() {
    revision++;
    wantedMicrophone = false;
    startPromise = null;
    releaseCapture();
  }

  function clearChannel(channel: PlaybackChannel) {
    channel.sources.forEach(source => {
      source.onended = null;
      try { source.stop(); } catch { /* Source may have ended between packets. */ }
      source.disconnect();
    });
    channel.sources.clear();
    channel.nextAt = 0;
  }

  function clearPlayback() {
    channels.forEach(channel => { clearChannel(channel); channel.gain.disconnect(); });
    channels.clear();
  }

  function ensureContext(): AudioContext {
    if (disposed) throw cancelled();
    if (context) return context;
    const AudioCtor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtor) throw new Error('语音：当前浏览器不支持语音播放，请使用较新的浏览器。');
    context = new AudioCtor({ latencyHint: 'interactive' });
    master = context.createGain();
    master.gain.value = deafened ? 0 : 0.8;
    limiter = context.createDynamicsCompressor();
    limiter.threshold.value = -8;
    limiter.knee.value = 0;
    limiter.ratio.value = 20;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.15;
    master.connect(limiter).connect(context.destination);
    context.onstatechange = () => {
      if (!disposed && wantedMicrophone && context?.state !== 'running') {
        disableMicrophone();
        options.onError('语音被系统暂停，麦克风已关闭。返回游戏后请手动重新开启。');
      }
    };
    return context;
  }

  async function resumeAudio(audio: AudioContext) {
    if (audio.state !== 'running') await audio.resume();
    if (disposed) throw cancelled();
    if (audio.state !== 'running') throw new Error('语音：浏览器暂停了声音，请再次点击开启收听。');
  }

  async function startListening(): Promise<void> {
    try { await resumeAudio(ensureContext()); }
    catch (error) {
      if (!disposed) options.onError(error instanceof Error && error.message.startsWith('语音：') ? error.message.slice(3) : '浏览器暂时无法播放语音，请再次点击开启收听。');
      throw error;
    }
  }

  function loadWorklet(audio: AudioContext): Promise<void> {
    if (!audio.audioWorklet || typeof AudioWorkletNode === 'undefined') {
      throw new Error('语音：当前浏览器不支持实时语音采集，请使用较新的 Safari 或 Chrome。');
    }
    if (!workletReady) {
      workletReady = audio.audioWorklet.addModule('/voice-worklet.js?v=1').catch(error => {
        workletReady = null;
        throw error;
      });
    }
    return workletReady;
  }

  function setMicrophone(enabled: boolean): Promise<void> {
    if (!enabled) { disableMicrophone(); return Promise.resolve(); }
    if (disposed) return Promise.reject(cancelled());
    if (microphoneEnabled) return startListening();
    if (startPromise) return startPromise;

    const ticket = ++revision;
    wantedMicrophone = true;
    const current = () => !disposed && wantedMicrophone && ticket === revision;
    let obtained: MediaStream | null = null;
    const task = (async () => {
      try {
        if (document.hidden) throw new Error('语音：请保持游戏页面在前台，再打开麦克风。');
        if (window.isSecureContext === false || !navigator.mediaDevices?.getUserMedia) {
          throw new Error('语音：麦克风需要 HTTPS 安全网页和受支持的浏览器。');
        }
        const audio = ensureContext();
        // All three begin during the button action. If another branch rejects,
        // the stream continuation still stops any permission grant that arrives late.
        const loading = loadWorklet(audio);
        const resuming = resumeAudio(audio);
        const media = navigator.mediaDevices.getUserMedia({
          audio: { channelCount: { ideal: 1 }, echoCancellation: true, noiseSuppression: true, autoGainControl: true },
          video: false,
        }).then(value => {
          obtained = value;
          if (!current()) { stopTracks(value); obtained = null; throw cancelled(); }
          // Permission may finish before addModule()/resume(). Make the stream
          // cancellable immediately, rather than waiting for Promise.all.
          stream = value;
          return value;
        });
        const [, , capture] = await Promise.all([loading, resuming, media]);
        if (!current()) throw cancelled();
        await resumeAudio(audio);
        if (!current()) throw cancelled();
        stream = capture;
        const input = audio.createMediaStreamSource(capture);
        const highpass = audio.createBiquadFilter();
        highpass.type = 'highpass'; highpass.frequency.value = 80; highpass.Q.value = 0.707;
        const lowpass = audio.createBiquadFilter();
        lowpass.type = 'lowpass'; lowpass.frequency.value = 6800; lowpass.Q.value = 0.707;
        const worklet = new AudioWorkletNode(audio, 'room-voice-capture', {
          numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1],
          channelCount: 1, channelCountMode: 'explicit', channelInterpretation: 'speakers',
        });
        processor = worklet;
        const silentSink = audio.createGain();
        silentSink.gain.value = 0;
        captureNodes = [input, highpass, lowpass, worklet, silentSink];
        worklet.port.onmessage = event => {
          if (!current() || !microphoneEnabled) return;
          const message = event.data;
          if (message?.type === 'speaking') { setSpeaking(message.speaking === true); return; }
          if (message?.type !== 'pcm' || !(message.pcm instanceof ArrayBuffer) || message.pcm.byteLength !== VOICE_PACKET_BYTES) return;
          try { options.onPacket(encodeVoicePacket(message.pcm), ++sequence); }
          catch {
            disableMicrophone();
            options.onError('语音发送已中断，麦克风已关闭，请重新连接房间。');
          }
        };
        worklet.onprocessorerror = () => {
          if (!current()) return;
          disableMicrophone();
          options.onError('麦克风处理已中断，请重新开启麦克风。');
        };
        capture.getAudioTracks().forEach(track => {
          track.onended = () => {
            if (!current()) return;
            disableMicrophone();
            options.onError('麦克风连接已断开，请检查设备后重新开启。');
          };
        });
        // Worklet output is always zero and its sink is muted: no local monitor.
        input.connect(highpass).connect(lowpass).connect(worklet).connect(silentSink).connect(audio.destination);
        setMicrophoneState(true);
      } catch (error) {
        const wasCurrent = current();
        stopTracks(obtained);
        obtained = null;
        if (wasCurrent) {
          disableMicrophone();
          options.onError(microphoneMessage(error));
        }
        throw wasCurrent ? error : cancelled();
      }
    })();
    startPromise = task;
    // Attach both handlers so cleanup never creates an unhandled rejected promise.
    void task.then(() => { if (startPromise === task) startPromise = null; }, () => { if (startPromise === task) startPromise = null; });
    return task;
  }

  function play(playerId: string, encoded: string): void {
    const audio = context;
    if (disposed || deafened || document.hidden || !audio || !master || audio.state !== 'running' || !playerId) return;
    let samples: Float32Array;
    try { samples = decodeVoicePacket(encoded); } catch { return; }
    const now = audio.currentTime;
    channels.forEach((channel, id) => {
      if (now - channel.heardAt > 8 && channel.sources.size === 0) { channel.gain.disconnect(); channels.delete(id); }
    });
    let channel = channels.get(playerId);
    if (!channel) {
      if (channels.size >= 8) return;
      const gain = audio.createGain(); gain.gain.value = 0.9; gain.connect(master);
      channel = { nextAt: now + 0.06, heardAt: now, gain, sources: new Set() };
      channels.set(playerId, channel);
    }
    channel.heardAt = now;
    // Prefer current speech over replaying a backlog after network congestion.
    if (channel.nextAt - now + PACKET_DURATION > 0.4 || channel.sources.size > 5) {
      clearChannel(channel);
      channel.nextAt = now + 0.06;
    }
    if (channel.nextAt < now) channel.nextAt = now + 0.04;
    const buffer = audio.createBuffer(1, samples.length, VOICE_SAMPLE_RATE);
    buffer.getChannelData(0).set(samples);
    const source = audio.createBufferSource(); source.buffer = buffer;
    source.connect(channel.gain);
    channel.sources.add(source);
    const ownChannel = channel;
    source.onended = () => { ownChannel.sources.delete(source); source.disconnect(); };
    const startAt = Math.max(channel.nextAt, now + 0.01);
    channel.nextAt = startAt + PACKET_DURATION;
    source.start(startAt);
  }

  function setDeafened(value: boolean): void {
    deafened = value;
    if (context && master) master.gain.setValueAtTime(value ? 0 : 0.8, context.currentTime);
    if (value) clearPlayback();
  }

  function onVisibility() {
    if (!document.hidden) return;
    clearPlayback();
    if (wantedMicrophone || microphoneEnabled) {
      disableMicrophone();
      options.onError('页面切到后台，麦克风已关闭。回来后请手动重新开启。');
    }
  }

  function stop(): void {
    if (disposed) return;
    disposed = true;
    disableMicrophone();
    document.removeEventListener('visibilitychange', onVisibility);
    clearPlayback();
    if (context) {
      context.onstatechange = null;
      master?.disconnect(); limiter?.disconnect();
      void context.close().catch(() => {});
    }
    context = null; master = null; limiter = null; workletReady = null;
  }

  document.addEventListener('visibilitychange', onVisibility);
  return { startListening, setMicrophone, play, setDeafened, stop, isMicrophoneEnabled: () => microphoneEnabled };
}
