/* Analog VU meters with a glowing needle, and the holographic sound orb. Both draw on canvas. */

const reduced = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

function fit(c: HTMLCanvasElement): [CanvasRenderingContext2D, number, number, number] {
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const W = Math.max(40, Math.round(c.clientWidth * dpr)), H = Math.max(40, Math.round(c.clientHeight * dpr));
  if (c.width !== W || c.height !== H) { c.width = W; c.height = H; }
  return [c.getContext('2d')!, W, H, dpr];
}

export class VU {
  canvas = document.createElement('canvas');
  private needle = -40; // dB shown
  private peakHold = 0;
  constructor(private label: string, private tint: 'cyan' | 'amber') { this.canvas.className = 'vu-c'; this.canvas.setAttribute('aria-hidden', 'true'); }

  /** db = current level in dBFS (VU 0 = -18 dBFS) */
  update(db: number) {
    const vu = db + 18;
    const target = Math.max(-22, Math.min(4, vu));
    // VU ballistics: ~300 ms
    this.needle += (target - this.needle) * (reduced ? 1 : 0.16);
    if (vu > 0) this.peakHold = 30; else if (this.peakHold > 0) this.peakHold--;
    this.draw();
  }

  draw() {
    const [g, W, H, dpr] = fit(this.canvas);
    g.clearRect(0, 0, W, H);
    const cx = W / 2, cy = H * 0.97, R = Math.min(W * 0.5, H * 0.86);
    const map = (vu: number) => { const f = (vu + 20) / 23; return (-50 + f * 100) * (Math.PI / 180); };
    const col = this.tint === 'cyan' ? '63,245,236' : '255,201,122';
    // face glow
    const bg = g.createRadialGradient(cx, cy, R * 0.2, cx, cy, R * 1.1);
    bg.addColorStop(0, `rgba(${col},.10)`); bg.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = bg; g.fillRect(0, 0, W, H);
    // scale arc
    g.lineCap = 'round';
    g.lineWidth = 2 * dpr;
    g.strokeStyle = 'rgba(255,255,255,.35)';
    g.beginPath(); g.arc(cx, cy, R * 0.82, -Math.PI / 2 + map(-20), -Math.PI / 2 + map(0)); g.stroke();
    g.strokeStyle = 'rgba(255,93,108,.9)'; g.lineWidth = 4 * dpr;
    g.beginPath(); g.arc(cx, cy, R * 0.82, -Math.PI / 2 + map(0), -Math.PI / 2 + map(3)); g.stroke();
    g.font = `700 ${Math.max(8, R / dpr * 0.13) * dpr}px Inter, system-ui, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const m of [-20, -10, -7, -5, -3, -1, 0, 1, 2, 3]) {
      const a = map(m) - Math.PI / 2;
      const r0 = R * 0.82, r1 = R * (m % 5 === 0 || m === -3 || m === -7 ? 0.74 : 0.77);
      g.strokeStyle = m >= 0 ? 'rgba(255,93,108,.95)' : 'rgba(255,255,255,.55)'; g.lineWidth = 1.5 * dpr;
      g.beginPath(); g.moveTo(cx + r0 * Math.cos(a), cy + r0 * Math.sin(a)); g.lineTo(cx + r1 * Math.cos(a), cy + r1 * Math.sin(a)); g.stroke();
      if ((R / dpr < 80 ? [-20, -10, 0] : [-20, -10, -5, 0, 3]).includes(m)) {
        g.fillStyle = m >= 0 ? 'rgba(255,140,150,.95)' : 'rgba(214,220,245,.75)';
        g.fillText(m > 0 ? `+${m}` : String(m), cx + R * 0.62 * Math.cos(a), cy + R * 0.62 * Math.sin(a));
      }
    }
    g.fillStyle = `rgba(${col},.9)`; g.font = `800 ${10 * dpr}px Inter, system-ui, sans-serif`;
    g.fillText(this.label, cx, cy - R * 0.24);
    // needle with glow
    const a = map(this.needle) - Math.PI / 2;
    g.save();
    g.shadowColor = `rgba(${col},.9)`; g.shadowBlur = 12 * dpr;
    g.strokeStyle = `rgb(${col})`; g.lineWidth = 2.2 * dpr;
    g.beginPath(); g.moveTo(cx + R * 0.1 * Math.cos(a), cy + R * 0.1 * Math.sin(a)); g.lineTo(cx + R * 0.9 * Math.cos(a), cy + R * 0.9 * Math.sin(a)); g.stroke();
    g.restore();
    // peak LED
    g.fillStyle = this.peakHold > 0 ? '#ff5d6c' : 'rgba(255,93,108,.18)';
    g.beginPath(); g.arc(W - 12 * dpr, 12 * dpr, 4 * dpr, 0, Math.PI * 2); g.fill();
    if (this.peakHold > 0) { g.shadowColor = '#ff5d6c'; g.shadowBlur = 10 * dpr; g.fill(); g.shadowBlur = 0; }
  }
}

/** The holographic orb: a glowing core, a tilted 3D ring of particles and a spectrum halo that move with the sound. */
export class Orb {
  canvas = document.createElement('canvas');
  private t = 0;
  private lvl = 0;
  private spec = new Float32Array(64);
  private pts: { a: number; r: number; z: number; s: number }[] = [];
  constructor() {
    this.canvas.className = 'orb-c';
    this.canvas.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 260; i++) this.pts.push({ a: Math.random() * Math.PI * 2, r: 0.62 + Math.random() * 0.34, z: (Math.random() - 0.5) * 0.12, s: 0.4 + Math.random() * 1.2 });
  }
  feed(levelDb: number, spectrum: Float32Array | null) {
    const l = Math.max(0, Math.min(1, (levelDb + 50) / 50));
    this.lvl += (l - this.lvl) * 0.2;
    if (spectrum) for (let i = 0; i < 64; i++) { const v = spectrum[i] ?? 0; this.spec[i] += (v - this.spec[i]) * 0.3; }
    else for (let i = 0; i < 64; i++) this.spec[i] *= 0.92;
  }
  draw(dt = 16) {
    const [g, W, H, dpr] = fit(this.canvas);
    this.t += reduced ? 0 : dt / 1000;
    g.clearRect(0, 0, W, H);
    const cx = W / 2, cy = H / 2, R = Math.min(W, H) * 0.42;
    const L = this.lvl;
    g.globalCompositeOperation = 'lighter';
    // outer halo
    const halo = g.createRadialGradient(cx, cy, R * 0.1, cx, cy, R * 1.25);
    halo.addColorStop(0, `rgba(63,245,236,${0.18 + L * 0.25})`); halo.addColorStop(0.5, `rgba(122,92,255,${0.08 + L * 0.12})`); halo.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = halo; g.fillRect(0, 0, W, H);
    // spectrum halo bars
    for (let i = 0; i < 64; i++) {
      for (const side of [1, -1]) {
        const a = -Math.PI / 2 + side * (i / 64) * Math.PI;
        const v = this.spec[i];
        const r0 = R * 0.62, r1 = r0 + R * (0.04 + v * 0.42);
        g.strokeStyle = `rgba(${Math.round(63 + (161 - 63) * (i / 64))},${Math.round(245 - 113 * (i / 64))},${Math.round(236 + 19 * (i / 64))},${0.35 + v * 0.6})`;
        g.lineWidth = Math.max(1, R * 0.022);
        g.beginPath(); g.moveTo(cx + r0 * Math.cos(a), cy + r0 * Math.sin(a)); g.lineTo(cx + r1 * Math.cos(a), cy + r1 * Math.sin(a)); g.stroke();
      }
    }
    // core sphere
    const pr = R * (0.42 + L * 0.06);
    const core = g.createRadialGradient(cx - pr * 0.3, cy - pr * 0.35, pr * 0.05, cx, cy, pr);
    core.addColorStop(0, 'rgba(255,255,255,.95)'); core.addColorStop(0.25, 'rgba(140,250,245,.85)'); core.addColorStop(0.7, 'rgba(60,120,255,.45)'); core.addColorStop(1, 'rgba(40,20,120,0)');
    g.fillStyle = core; g.beginPath(); g.arc(cx, cy, pr, 0, Math.PI * 2); g.fill();
    // inner wave lines (hologram)
    g.lineWidth = 1.2 * dpr;
    for (let k = 0; k < 5; k++) {
      g.strokeStyle = `rgba(200,255,252,${0.18 + L * 0.3})`;
      g.beginPath();
      for (let x = -1; x <= 1.001; x += 0.04) {
        const yy = Math.sin(x * 6 + this.t * (2 + k) + k) * (0.08 + L * 0.25) * Math.cos((x * Math.PI) / 2) + (k - 2) * 0.12;
        const px = cx + x * pr * 0.85, py = cy + yy * pr;
        if (x === -1) g.moveTo(px, py); else g.lineTo(px, py);
      }
      g.stroke();
    }
    // tilted particle ring (3D)
    const tilt = 1.15, rot = this.t * 0.35;
    for (const p of this.pts) {
      const a = p.a + rot * (0.6 + p.r * 0.5);
      const x = Math.cos(a) * p.r, z = Math.sin(a) * p.r;
      const y = p.z + Math.sin(a * 3 + this.t) * 0.02;
      const yr = y * Math.cos(tilt) - z * Math.sin(tilt), zr = y * Math.sin(tilt) + z * Math.cos(tilt);
      const depth = (zr + 1) / 2;
      const size = (0.6 + depth * 1.6) * p.s * dpr * (1 + L * 0.8);
      g.fillStyle = `rgba(${depth > 0.5 ? '150,250,245' : '170,140,255'},${0.25 + depth * 0.65})`;
      g.beginPath(); g.arc(cx + x * R * 1.18, cy + yr * R * 1.18, size, 0, Math.PI * 2); g.fill();
    }
    // orbit rings
    g.strokeStyle = 'rgba(63,245,236,.35)'; g.lineWidth = 1 * dpr;
    g.beginPath(); g.ellipse(cx, cy, R * 1.18, R * 1.18 * Math.cos(tilt), 0, 0, Math.PI * 2); g.stroke();
    g.strokeStyle = 'rgba(161,132,255,.25)';
    g.beginPath(); g.ellipse(cx, cy, R * 0.98, R * 0.98, 0, 0, Math.PI * 2); g.stroke();
    g.globalCompositeOperation = 'source-over';
  }
}
