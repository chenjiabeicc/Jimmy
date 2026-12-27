/* Raw microphone PCM only. No output audio is ever monitored locally. */
class RoomVoiceCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.active = true;
    this.ratio = sampleRate / 16000;
    this.remaining = this.ratio;
    this.weighted = 0;
    this.frame = new Float32Array(1600);
    this.position = 0;
    this.warmup = 3;
    this.hangover = 0;
    this.speaking = false;
    this.preroll = null;
    this.port.onmessage = event => {
      if (event.data?.type === 'stop') { this.active = false; this.preroll = null; }
    };
  }

  flush() {
    let energy = 0, peak = 0;
    const pcm = new ArrayBuffer(3200);
    const view = new DataView(pcm);
    for (let i = 0; i < 1600; i++) {
      const value = Math.max(-1, Math.min(1, this.frame[i]));
      energy += value * value;
      peak = Math.max(peak, Math.abs(value));
      view.setInt16(i * 2, Math.round(value < 0 ? value * 32768 : value * 32767), true);
    }
    const speech = Math.sqrt(energy / 1600) >= 0.0045 || peak >= 0.035;
    if (speech) this.hangover = 3;
    else this.hangover = Math.max(0, this.hangover - 1);
    const open = speech || this.hangover > 0;
    // A previous 100 ms frame preserves weak leading consonants at gate opening.
    if (open && !this.speaking && this.preroll) {
      this.port.postMessage({ type: 'pcm', pcm: this.preroll }, [this.preroll]);
      this.preroll = null;
    }
    if (open !== this.speaking) {
      this.speaking = open;
      this.port.postMessage({ type: 'speaking', speaking: open });
    }
    if (open || this.warmup > 0) {
      this.port.postMessage({ type: 'pcm', pcm }, [pcm]);
      this.preroll = null;
    } else this.preroll = pcm;
    this.warmup = Math.max(0, this.warmup - 1);
    this.position = 0;
  }

  process(inputs, outputs) {
    for (const output of outputs) for (const channel of output) channel.fill(0);
    if (!this.active) return false;
    const channels = inputs[0];
    if (!channels?.length || !channels[0]?.length) return true;
    const length = channels[0].length;
    for (let i = 0; i < length; i++) {
      let mono = 0;
      for (let c = 0; c < channels.length; c++) mono += channels[c][i] || 0;
      mono /= channels.length;
      let available = 1;
      // Fractional-area resampling carries its phase across every render quantum.
      // The main-thread graph low-passes at 6.8 kHz before this downsampling step.
      while (available > 1e-9) {
        const weight = Math.min(available, this.remaining);
        this.weighted += mono * weight;
        this.remaining -= weight;
        available -= weight;
        if (this.remaining <= 1e-9) {
          this.frame[this.position++] = this.weighted / this.ratio;
          this.remaining = this.ratio;
          this.weighted = 0;
          if (this.position === 1600) this.flush();
        }
      }
    }
    return true;
  }
}
registerProcessor('room-voice-capture', RoomVoiceCapture);
