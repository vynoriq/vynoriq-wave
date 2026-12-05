/* Plays the cleaned sound and the original side by side, so Before/After switches without a gap. */
import { SR } from './engine/dsp';

export class Player {
  ctx: AudioContext | null = null;
  private after: AudioBuffer | null = null;
  private before: AudioBuffer | null = null;
  private srcA: AudioBufferSourceNode | null = null;
  private srcB: AudioBufferSourceNode | null = null;
  private gA: GainNode | null = null;
  private gB: GainNode | null = null;
  analyser: AnalyserNode | null = null;   // cleaned sound (OUT)
  analyserIn: AnalyserNode | null = null; // original sound (IN), always measured even while muted
  private startedAt = 0;
  private offset = 0;
  playing = false;
  loop = false;
  showBefore = false;
  beforeGain = 1;
  /** seconds of the original that come before the cleaned timeline (trim) */
  beforeOffset = 0;
  onEnd: () => void = () => {};

  private ensure() {
    if (!this.ctx) {
      this.ctx = new AudioContext({ sampleRate: SR, latencyHint: 'playback' });
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 2048;
      this.analyser.connect(this.ctx.destination);
      this.analyserIn = this.ctx.createAnalyser();
      this.analyserIn.fftSize = 2048;
    }
    return this.ctx;
  }

  private toBuf(ch: Float32Array[]): AudioBuffer {
    const ctx = this.ensure();
    const b = ctx.createBuffer(ch.length, Math.max(1, ch[0].length), SR);
    ch.forEach((d, c) => b.copyToChannel(d as Float32Array<ArrayBuffer>, c));
    return b;
  }

  setBefore(ch: Float32Array[]) { this.before = this.toBuf(ch); }
  setAfter(ch: Float32Array[]) {
    const was = this.playing, t = this.time;
    if (was) this.halt();
    this.after = this.toBuf(ch);
    this.offset = Math.min(t, this.after.duration);
    if (was) void this.play();
  }

  get duration() { return this.after?.duration ?? 0; }
  get time(): number {
    if (!this.playing || !this.ctx) return this.offset;
    const t = this.offset + (this.ctx.currentTime - this.startedAt);
    return this.loop && this.duration ? t % this.duration : Math.min(t, this.duration);
  }

  async play() {
    if (!this.after) return;
    const ctx = this.ensure();
    if (ctx.state === 'suspended') await ctx.resume();
    if (this.offset >= this.duration - 0.01) this.offset = 0;
    this.gA = ctx.createGain(); this.gB = ctx.createGain();
    this.gA.connect(this.analyser!); this.gB.connect(ctx.destination);
    this.srcA = ctx.createBufferSource(); this.srcA.buffer = this.after; this.srcA.connect(this.gA);
    this.srcA.loop = this.loop;
    this.applyMix(true);
    const when = ctx.currentTime + 0.03;
    this.srcA.start(when, this.offset);
    if (this.before) {
      this.srcB = ctx.createBufferSource(); this.srcB.buffer = this.before; this.srcB.connect(this.gB); this.srcB.connect(this.analyserIn!);
      const bo = this.offset + this.beforeOffset;
      if (bo < this.before.duration) this.srcB.start(when, bo);
    }
    this.startedAt = when;
    this.playing = true;
    this.srcA.onended = () => { if (this.playing && this.srcA && !this.loop) { this.halt(); this.offset = 0; this.onEnd(); } };
  }

  private halt() {
    const t = this.time;
    for (const s of [this.srcA, this.srcB]) { if (s) { s.onended = null; try { s.stop(); } catch { /* not started */ } s.disconnect(); } }
    this.gA?.disconnect(); this.gB?.disconnect();
    this.srcA = this.srcB = null;
    this.playing = false;
    this.offset = t;
  }

  pause() { if (this.playing) this.halt(); }
  stop() { this.halt(); this.offset = 0; }
  seek(t: number) {
    const was = this.playing;
    if (was) this.halt();
    this.offset = Math.max(0, Math.min(t, this.duration));
    if (was) void this.play();
  }
  setLoop(v: boolean) { this.loop = v; if (this.srcA) this.srcA.loop = v; }

  applyMix(now = false) {
    if (!this.ctx || !this.gA || !this.gB) return;
    const t = this.ctx.currentTime, r = now ? 0 : 0.015;
    this.gA.gain.setTargetAtTime(this.showBefore ? 0 : 1, t, r || 0.001);
    this.gB.gain.setTargetAtTime(this.showBefore ? this.beforeGain : 0, t, r || 0.001);
  }
  setBeforeOn(v: boolean) { this.showBefore = v; this.applyMix(); }

  /** Current level for the meter, in dBFS (peak of the last ~40 ms). */
  meter(which: 'in' | 'out' = 'out'): number {
    const an = which === 'in' ? this.analyserIn : this.analyser;
    if (!an || !this.playing) return -90;
    const d = new Float32Array(an.fftSize);
    an.getFloatTimeDomainData(d);
    let m = 0;
    for (const v of d) m = Math.max(m, Math.abs(v));
    return 20 * Math.log10(m + 1e-9);
  }

  /** 64 bands, 0..1, of what is heard right now (for the orb). */
  spectrum(): Float32Array | null {
    const an = this.showBefore ? this.analyserIn : this.analyser;
    if (!an || !this.playing) return null;
    const d = new Float32Array(an.frequencyBinCount);
    an.getFloatFrequencyData(d);
    const out = new Float32Array(64);
    for (let i = 0; i < 64; i++) {
      const a = Math.floor(2 * Math.pow(400, i / 64)), b = Math.max(a + 1, Math.floor(2 * Math.pow(400, (i + 1) / 64)));
      let m = -140;
      for (let k = a; k < b && k < d.length; k++) m = Math.max(m, d[k]);
      out[i] = Math.max(0, Math.min(1, (m + 90) / 70));
    }
    return out;
  }
}
