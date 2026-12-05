/* The screen: waveform (cleaned over a faint original) or spectrum, zoom, playhead, and manual-clean regions. */
import { SR, fft } from './engine/dsp';

export interface ViewHost {
  time: () => number;
  seek: (t: number) => void;
  manual: () => boolean;
  regions: () => [number, number][];
  addRegion: (a: number, b: number) => void;
  removeRegionAt: (t: number) => boolean;
}

export class View {
  canvas = document.createElement('canvas');
  bar = document.createElement('div');
  private thumb = document.createElement('span');
  private after: Float32Array | null = null;
  private before: Float32Array | null = null;
  private beforeGain = 1;
  private beforeOffset = 0;
  clicks: number[] = [];
  mode: 'wave' | 'spec' = 'wave';
  showBefore = false;
  v0 = 0; v1 = 1; // visible range, seconds
  private sel: [number, number] | null = null;
  private specCache: { key: string; img: ImageData } | null = null;
  private dur = 1;

  constructor(private host: ViewHost) {
    this.canvas.className = 'sa-canvas';
    this.bar.className = 'sa-scroll';
    this.thumb.className = 'sa-thumb';
    this.bar.append(this.thumb);
    this.bind();
    new ResizeObserver(() => this.draw()).observe(this.canvas);
  }

  setData(after: Float32Array, before: Float32Array | null, beforeGain: number, beforeOffset: number) {
    const keep = this.after && this.v1 - this.v0 < this.dur - 0.01;
    this.after = after; this.before = before; this.beforeGain = beforeGain; this.beforeOffset = beforeOffset;
    this.dur = Math.max(0.1, after.length / SR);
    if (!keep) { this.v0 = 0; this.v1 = this.dur; }
    this.v1 = Math.min(this.v1, this.dur);
    this.specCache = null;
    this.draw();
  }

  get zoom() { return this.dur / Math.max(0.01, this.v1 - this.v0); }
  fit() { this.v0 = 0; this.v1 = this.dur; this.specCache = null; this.draw(); }
  zoomBy(k: number, at?: number) {
    const span = Math.min(this.dur, Math.max(0.05, (this.v1 - this.v0) / k));
    const c = at ?? (this.host.time() >= this.v0 && this.host.time() <= this.v1 ? this.host.time() : (this.v0 + this.v1) / 2);
    const f = (c - this.v0) / (this.v1 - this.v0 || 1);
    this.v0 = Math.max(0, Math.min(this.dur - span, c - f * span));
    this.v1 = this.v0 + span;
    this.specCache = null;
    this.draw();
  }
  private pan(ds: number) {
    const span = this.v1 - this.v0;
    this.v0 = Math.max(0, Math.min(this.dur - span, this.v0 + ds));
    this.v1 = this.v0 + span;
    this.specCache = null;
    this.draw();
  }

  private xToT(x: number) { const r = this.canvas.getBoundingClientRect(); return this.v0 + ((x - r.left) / r.width) * (this.v1 - this.v0); }

  private bind() {
    let down: number | null = null, moved = false;
    this.canvas.addEventListener('pointerdown', (e) => {
      down = this.xToT(e.clientX); moved = false;
      this.canvas.setPointerCapture(e.pointerId);
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (down === null) return;
      const t = this.xToT(e.clientX);
      if (Math.abs(t - down) > (this.v1 - this.v0) / 300) moved = true;
      if (moved && this.host.manual()) { this.sel = [Math.min(down, t), Math.max(down, t)]; this.draw(); }
    });
    const up = (e: PointerEvent) => {
      if (down === null) return;
      const t = this.xToT(e.clientX);
      if (this.host.manual() && moved && this.sel) {
        const [a, b] = this.sel;
        if (b - a > 0.004) this.host.addRegion(Math.max(0, a), Math.min(this.dur, b));
      } else if (!moved) {
        if (!(this.host.manual() && this.host.removeRegionAt(t))) this.host.seek(Math.max(0, Math.min(this.dur, t)));
      }
      this.sel = null; down = null; this.draw();
    };
    this.canvas.addEventListener('pointerup', up);
    this.canvas.addEventListener('pointercancel', () => { down = null; this.sel = null; this.draw(); });
    this.canvas.addEventListener('wheel', (e) => {
      if (e.ctrlKey || e.metaKey) { e.preventDefault(); this.zoomBy(e.deltaY < 0 ? 1.25 : 0.8, this.xToT(e.clientX)); }
      else if (Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.shiftKey) { e.preventDefault(); this.pan(((e.deltaX || e.deltaY) / 600) * (this.v1 - this.v0)); }
    }, { passive: false });
    let drag: { x: number; v: number } | null = null;
    this.thumb.addEventListener('pointerdown', (e) => { drag = { x: e.clientX, v: this.v0 }; this.thumb.setPointerCapture(e.pointerId); });
    this.thumb.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const w = this.bar.getBoundingClientRect().width;
      const span = this.v1 - this.v0;
      this.v0 = Math.max(0, Math.min(this.dur - span, drag.v + ((e.clientX - drag.x) / w) * this.dur));
      this.v1 = this.v0 + span; this.specCache = null; this.draw();
    });
    this.thumb.addEventListener('pointerup', () => { drag = null; });
  }

  /** Follow the playhead when zoomed. */
  follow(t: number) {
    const span = this.v1 - this.v0;
    if (span < this.dur - 0.01 && (t > this.v1 || t < this.v0)) { this.v0 = Math.max(0, Math.min(this.dur - span, t - span * 0.1)); this.v1 = this.v0 + span; this.specCache = null; }
  }

  draw() {
    const c = this.canvas, dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = Math.max(50, Math.round(c.clientWidth * dpr)), H = Math.max(50, Math.round(c.clientHeight * dpr));
    if (c.width !== W || c.height !== H) { c.width = W; c.height = H; this.specCache = null; }
    const g = c.getContext('2d')!;
    g.clearRect(0, 0, W, H);
    const manual = this.host.manual();
    g.fillStyle = manual ? 'rgba(62,224,143,.07)' : 'rgba(6,7,11,.55)';
    g.fillRect(0, 0, W, H);
    if (!this.after) return;
    const span = this.v1 - this.v0;
    const X = (t: number) => ((t - this.v0) / span) * W;
    // time grid
    g.fillStyle = 'rgba(255,255,255,.35)'; g.font = `${11 * dpr}px Inter, system-ui, sans-serif`;
    const step = [0.01, 0.05, 0.1, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600].find((s) => span / s < 10) ?? 1200;
    for (let t = Math.ceil(this.v0 / step) * step; t < this.v1; t += step) {
      const x = X(t);
      g.fillStyle = 'rgba(255,255,255,.06)'; g.fillRect(x, 0, 1, H);
      g.fillStyle = 'rgba(255,255,255,.4)';
      const m = Math.floor(t / 60), s = t - m * 60;
      g.fillText(step < 1 ? `${m}:${s.toFixed(2).padStart(5, '0')}` : `${m}:${String(Math.round(s)).padStart(2, '0')}`, x + 4 * dpr, H - 6 * dpr);
    }
    if (this.mode === 'spec') this.drawSpec(g, W, H);
    else this.drawWave(g, W, H, X);
    // manual-clean regions (striped)
    for (const [a, b] of this.host.regions()) {
      const x0 = X(a), x1 = X(b);
      if (x1 < 0 || x0 > W) continue;
      g.save(); g.beginPath(); g.rect(x0, 0, Math.max(2, x1 - x0), H); g.clip();
      g.fillStyle = 'rgba(255,111,181,.16)'; g.fillRect(x0, 0, x1 - x0, H);
      g.strokeStyle = 'rgba(255,111,181,.55)'; g.lineWidth = 2 * dpr;
      for (let x = x0 - H; x < x1; x += 10 * dpr) { g.beginPath(); g.moveTo(x, H); g.lineTo(x + H, 0); g.stroke(); }
      g.restore();
    }
    if (this.sel) { g.fillStyle = 'rgba(255,93,108,.35)'; g.fillRect(X(this.sel[0]), 0, X(this.sel[1]) - X(this.sel[0]), H); }
    // removed clicks
    g.fillStyle = 'rgba(255,201,122,.8)';
    for (const t of this.clicks) { const x = X(t); if (x >= 0 && x <= W) { g.beginPath(); g.moveTo(x - 4 * dpr, 0); g.lineTo(x + 4 * dpr, 0); g.lineTo(x, 7 * dpr); g.fill(); } }
    // playhead
    const px = X(this.host.time());
    g.fillStyle = '#fff'; g.fillRect(px - dpr / 2, 0, Math.max(1, dpr), H);
    // scrollbar
    const z = span / this.dur;
    this.bar.hidden = z > 0.999;
    this.thumb.style.left = `${(this.v0 / this.dur) * 100}%`;
    this.thumb.style.width = `${Math.max(3, z * 100)}%`;
  }

  private drawWave(g: CanvasRenderingContext2D, W: number, H: number, X: (t: number) => number) {
    const mid = H / 2, amp = H * 0.46;
    const peaks = (d: Float32Array, off: number, gain: number, fill: string | CanvasGradient) => {
      g.fillStyle = fill;
      const s0 = (this.v0 + off) * SR, spp = ((this.v1 - this.v0) * SR) / W;
      for (let x = 0; x < W; x++) {
        const a = Math.floor(s0 + x * spp), b = Math.max(a + 1, Math.floor(s0 + (x + 1) * spp));
        if (b <= 0 || a >= d.length) continue;
        let mn = 0, mx = 0;
        const st = Math.max(1, Math.floor((b - a) / 400));
        for (let i = Math.max(0, a); i < Math.min(d.length, b); i += st) { const v = d[i]; if (v < mn) mn = v; if (v > mx) mx = v; }
        const y0 = mid - Math.min(1, mx * gain) * amp, y1 = mid - Math.max(-1, mn * gain) * amp;
        g.fillRect(x, y0, 1, Math.max(1, y1 - y0));
      }
    };
    void X;
    if (this.before) peaks(this.before, this.beforeOffset, this.beforeGain, this.showBefore ? 'rgba(255,201,122,.85)' : 'rgba(255,255,255,.13)');
    if (!this.showBefore) {
      const grad = g.createLinearGradient(0, 0, W, 0);
      grad.addColorStop(0, '#3ff5ec'); grad.addColorStop(1, '#a184ff');
      peaks(this.after!, 0, 1, grad);
    }
    g.fillStyle = 'rgba(255,255,255,.12)'; g.fillRect(0, mid, W, 1);
  }

  private drawSpec(g: CanvasRenderingContext2D, W: number, H: number) {
    const src = this.showBefore && this.before ? this.before : this.after!;
    const off = this.showBefore ? this.beforeOffset : 0;
    const key = `${W}x${H}:${this.v0}:${this.v1}:${this.showBefore}:${src.length}`;
    if (!this.specCache || this.specCache.key !== key) {
      const N = 1024, img = g.createImageData(W, H);
      const re = new Float64Array(N), im = new Float64Array(N);
      const win = new Float64Array(N).map((_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
      const s0 = (this.v0 + off) * SR, spp = ((this.v1 - this.v0) * SR) / W;
      const fMax = 16000, fMin = 40;
      const rowBin = new Float64Array(H);
      for (let y = 0; y < H; y++) { const f = fMin * Math.pow(fMax / fMin, 1 - y / (H - 1)); rowBin[y] = (f / SR) * N; }
      const col = new Float64Array(N / 2);
      for (let x = 0; x < W; x++) {
        const c = Math.floor(s0 + x * spp) - N / 2;
        for (let i = 0; i < N; i++) { const j = c + i; re[i] = j >= 0 && j < src.length ? src[j] * win[i] : 0; im[i] = 0; }
        fft(re, im);
        for (let b = 0; b < N / 2; b++) col[b] = 10 * Math.log10(re[b] * re[b] + im[b] * im[b] + 1e-12);
        for (let y = 0; y < H; y++) {
          const b = Math.min(N / 2 - 1, Math.round(rowBin[y]));
          const v = Math.max(0, Math.min(1, (col[b] + 60) / 70));
          const o = (y * W + x) * 4;
          // dark → violet → cyan → white
          img.data[o] = v < 0.5 ? 40 + v * 2 * 121 : 161 - (v - 0.5) * 2 * 98 + (v > 0.85 ? (v - 0.85) * 600 : 0);
          img.data[o + 1] = v < 0.5 ? 10 + v * 2 * 122 : 132 + (v - 0.5) * 2 * 113;
          img.data[o + 2] = v < 0.5 ? 30 + v * 2 * 225 : 255 - (v - 0.5) * 2 * 19;
          img.data[o + 3] = 40 + v * 215;
        }
      }
      this.specCache = { key, img };
    }
    g.putImageData(this.specCache.img, 0, 0);
  }
}
