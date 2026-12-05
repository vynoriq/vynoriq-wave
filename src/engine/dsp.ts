/* Vynoriq Wave sound engine: plain functions on Float32Array channels at 48 kHz.
   Nothing here touches the DOM, so it runs in a Web Worker and in tests. */

export const SR = 48000;

/* ---------------- biquad filters (RBJ cookbook) ---------------- */
export type BandType = 'peak' | 'lowshelf' | 'highshelf' | 'hp' | 'lp' | 'notch';
export interface Band { type: BandType; f: number; g?: number; q?: number }
interface Coef { b0: number; b1: number; b2: number; a1: number; a2: number }

export function coef(b: Band, sr = SR): Coef {
  const f = Math.min(b.f, sr * 0.45);
  const w = (2 * Math.PI * f) / sr, cw = Math.cos(w), sw = Math.sin(w);
  const q = b.q ?? 0.707, A = Math.pow(10, (b.g ?? 0) / 40), al = sw / (2 * q);
  let b0 = 1, b1 = 0, b2 = 0, a0 = 1, a1 = 0, a2 = 0;
  switch (b.type) {
    case 'peak': b0 = 1 + al * A; b1 = -2 * cw; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * cw; a2 = 1 - al / A; break;
    case 'lowshelf': {
      const s = 2 * Math.sqrt(A) * al;
      b0 = A * ((A + 1) - (A - 1) * cw + s); b1 = 2 * A * ((A - 1) - (A + 1) * cw); b2 = A * ((A + 1) - (A - 1) * cw - s);
      a0 = (A + 1) + (A - 1) * cw + s; a1 = -2 * ((A - 1) + (A + 1) * cw); a2 = (A + 1) + (A - 1) * cw - s; break;
    }
    case 'highshelf': {
      const s = 2 * Math.sqrt(A) * al;
      b0 = A * ((A + 1) + (A - 1) * cw + s); b1 = -2 * A * ((A - 1) + (A + 1) * cw); b2 = A * ((A + 1) + (A - 1) * cw - s);
      a0 = (A + 1) - (A - 1) * cw + s; a1 = 2 * ((A - 1) - (A + 1) * cw); a2 = (A + 1) - (A - 1) * cw - s; break;
    }
    case 'hp': b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = (1 + cw) / 2; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; break;
    case 'lp': b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = (1 - cw) / 2; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; break;
    case 'notch': b0 = 1; b1 = -2 * cw; b2 = 1; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; break;
  }
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0 };
}

/** Run one biquad over x in place (transposed direct form II, double precision state). */
export function biquad(x: Float32Array, c: Coef): void {
  let z1 = 0, z2 = 0;
  const { b0, b1, b2, a1, a2 } = c;
  for (let i = 0; i < x.length; i++) {
    const v = x[i];
    const y = b0 * v + z1;
    z1 = b1 * v - a1 * y + z2;
    z2 = b2 * v - a2 * y;
    x[i] = y;
  }
}

/** Gain of a filter chain at frequency f, in dB (for drawing the EQ curve). */
export function responseDb(bands: Band[], f: number, sr = SR): number {
  const w = (2 * Math.PI * f) / sr;
  let db = 0;
  for (const b of bands) {
    const c = coef(b, sr);
    const cr = Math.cos(w), ci = -Math.sin(w), c2r = Math.cos(2 * w), c2i = -Math.sin(2 * w);
    const nr = c.b0 + c.b1 * cr + c.b2 * c2r, ni = c.b1 * ci + c.b2 * c2i;
    const dr = 1 + c.a1 * cr + c.a2 * c2r, di = c.a1 * ci + c.a2 * c2i;
    db += 10 * Math.log10((nr * nr + ni * ni) / Math.max(1e-20, dr * dr + di * di));
  }
  return db;
}

export const dbToGain = (db: number) => Math.pow(10, db / 20);
export const gainToDb = (g: number) => 20 * Math.log10(Math.max(1e-12, g));

/* ---------------- helpers ---------------- */
export function copyChannels(ch: Float32Array[]): Float32Array[] { return ch.map((c) => new Float32Array(c)); }

/** Short-time level in dB, one value per hop samples (RMS over win samples). */
export function levelDb(x: Float32Array, hop: number, win: number): Float32Array {
  const n = Math.ceil(x.length / hop), out = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    const a = Math.max(0, k * hop + (hop >> 1) - (win >> 1)), b = Math.min(x.length, a + win);
    let s = 0;
    for (let i = a; i < b; i++) s += x[i] * x[i];
    out[k] = 10 * Math.log10(s / Math.max(1, b - a) + 1e-12);
  }
  return out;
}

function percentile(v: Float32Array | number[], p: number): number {
  const a = Array.from(v).sort((x, y) => x - y);
  if (!a.length) return -100;
  return a[Math.min(a.length - 1, Math.max(0, Math.floor(p * (a.length - 1))))];
}

/** Mono mix used for analysis. */
export function monoOf(ch: Float32Array[]): Float32Array {
  if (ch.length === 1) return ch[0];
  const m = new Float32Array(ch[0].length);
  for (const c of ch) for (let i = 0; i < m.length; i++) m[i] += c[i] / ch.length;
  return m;
}

/** Speech level (dB): the loud part of the file. Pauses and noise don't pull it down. */
export function speechLevel(x: Float32Array): number {
  const L = levelDb(x, 480, 960);
  const loud = Array.from(L).filter((v) => v > -70);
  if (!loud.length) return -60;
  return percentile(loud, 0.85);
}

/* ---------------- align a processed copy with the dry signal ---------------- */
/** Finds how many samples `wet` lags behind `dry` (0..maxLag), using a few loud seconds. */
export function findLag(dry: Float32Array, wet: Float32Array, maxLag = 2400): number {
  const n = Math.min(dry.length, wet.length);
  if (n < maxLag * 4) return 0;
  // pick the loudest 2 s window to compare
  const L = levelDb(dry, SR / 2, SR / 2);
  let best = 0;
  for (let i = 1; i < L.length; i++) if (L[i] > L[best]) best = i;
  const start = Math.min(Math.max(0, best * (SR / 2) - SR / 2), Math.max(0, n - SR * 2 - maxLag));
  const len = Math.min(SR * 2, n - start - maxLag);
  let lag = 0, top = -Infinity;
  for (let d = 0; d <= maxLag; d += 1) {
    let s = 0;
    for (let i = start; i < start + len; i += 4) s += dry[i] * wet[i + d];
    if (s > top) { top = s; lag = d; }
  }
  return lag;
}

export function shiftLeft(x: Float32Array, lag: number): Float32Array {
  if (!lag) return x;
  const y = new Float32Array(x.length);
  y.set(x.subarray(lag));
  return y;
}

/* ---------------- FFT (radix-2, in place) ---------------- */
export function fft(re: Float64Array, im: Float64Array, inverse = false): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = ((inverse ? 2 : -2) * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ar = re[i + k + len / 2], ai = im[i + k + len / 2];
        const tr = ar * cr - ai * ci, ti = ar * ci + ai * cr;
        re[i + k + len / 2] = re[i + k] - tr; im[i + k + len / 2] = im[i + k] - ti;
        re[i + k] += tr; im[i + k] += ti;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}

/* ---------------- hum ---------------- */
/** Notches at the mains frequency and its first harmonics. */
export function removeHum(x: Float32Array, base: 50 | 60): void {
  for (let h = 1; h <= 6; h++) {
    const f = base * h;
    const c = coef({ type: 'notch', f, q: h === 1 ? 18 : 24 });
    biquad(x, c);
  }
}

/* ---------------- clicks ---------------- */
/** Finds short high-frequency bursts (mouth clicks, ticks) and takes out only their high part.
 *  sensitivity 0..1, size 'small' (≤1.5 ms) or 'large' (≤8 ms). Returns click positions in samples. */
export function removeClicks(ch: Float32Array[], sensitivity: number, size: 'small' | 'large'): number[] {
  const mono = monoOf(ch);
  const hp = new Float32Array(mono);
  const c = coef({ type: 'hp', f: 3500, q: 0.707 });
  biquad(hp, c); biquad(hp, c);
  const k = 14 - sensitivity * 10; // threshold over the local level
  const win = 960; // 20 ms local level
  const maxLen = size === 'small' ? 72 : 384;
  // running mean of |hp| over 20 ms
  const abs = new Float32Array(hp.length);
  for (let i = 0; i < hp.length; i++) abs[i] = Math.abs(hp[i]);
  const avg = new Float32Array(hp.length);
  let s = 0;
  for (let i = 0; i < abs.length; i++) {
    s += abs[i];
    if (i >= win) s -= abs[i - win];
    avg[Math.max(0, i - (win >> 1))] = s / Math.min(win, i + 1);
  }
  for (let i = Math.max(0, abs.length - (win >> 1)); i < abs.length; i++) avg[i] = avg[Math.max(0, abs.length - (win >> 1) - 1)];
  const floor = 0.004;
  const found: [number, number][] = [];
  let i = 0;
  while (i < abs.length) {
    if (abs[i] > floor && abs[i] > k * avg[i]) {
      let j = i;
      let last = i;
      while (j < abs.length && j - i < maxLen * 2) {
        if (abs[j] > k * 0.5 * avg[i]) last = j;
        if (j - last > 48) break;
        j++;
      }
      const len = last - i + 1;
      if (len <= maxLen) found.push([i, last]);
      i = last + 48;
    } else i++;
  }
  // take out the high band of each click with a short taper
  const pad = 48;
  for (const ch1 of ch) {
    const h = new Float32Array(ch1);
    biquad(h, c); biquad(h, c);
    for (const [a0, b0] of found) {
      const a = Math.max(0, a0 - pad), b = Math.min(ch1.length - 1, b0 + pad);
      const n = b - a + 1;
      for (let t = 0; t < n; t++) {
        const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * t) / Math.max(1, n - 1));
        ch1[a + t] -= h[a + t] * Math.min(1, w * 1.6);
      }
    }
  }
  return found.map(([a]) => a);
}

/* ---------------- room echo (late reverb) ---------------- */
/** Lowers the late tail of room echo with a spectral estimate (amount 0..1). */
export function reduceEcho(x: Float32Array, amount: number): Float32Array {
  if (amount <= 0) return x;
  const N = 1024, H = 256, bins = N / 2 + 1;
  const win = new Float64Array(N);
  for (let i = 0; i < N; i++) win[i] = Math.sqrt(0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N)); // sqrt-Hann for analysis+synthesis
  const frames = Math.ceil((x.length + N) / H);
  const out = new Float32Array(x.length + N);
  const norm = new Float32Array(x.length + N);
  const delayFrames = 10; // ~53 ms: what comes later than this counts as room tail
  const t60 = 0.5; // assumed room decay
  const decay = Math.exp((-6.9 * (delayFrames * H)) / (SR * t60)) * 2; // power decay over the delay
  const hist: Float64Array[] = [];
  const re = new Float64Array(N), im = new Float64Array(N);
  const floor = 1 - amount * 0.82; // power gain never goes below this (about -15 dB at full amount)
  for (let f = 0; f < frames; f++) {
    const off = f * H - N;
    for (let i = 0; i < N; i++) { const j = off + i; re[i] = j >= 0 && j < x.length ? x[j] * win[i] : 0; im[i] = 0; }
    fft(re, im);
    const p = new Float64Array(bins);
    for (let b = 0; b < bins; b++) p[b] = re[b] * re[b] + im[b] * im[b];
    // smoothed power history
    const prev = hist.length ? hist[hist.length - 1] : null;
    const sm = new Float64Array(bins);
    for (let b = 0; b < bins; b++) sm[b] = prev ? 0.6 * prev[b] + 0.4 * p[b] : p[b];
    hist.push(sm);
    if (hist.length > delayFrames + 1) hist.shift();
    const old = hist.length > delayFrames ? hist[0] : null;
    for (let b = 0; b < bins; b++) {
      let g = 1;
      if (old) {
        const late = decay * old[b];
        g = Math.max(floor, 1 - (amount * 1.4 * late) / (p[b] + 1e-12));
        g = Math.sqrt(Math.max(0, g));
      }
      re[b] *= g; im[b] *= g;
      if (b > 0 && b < N / 2) { re[N - b] = re[b]; im[N - b] = -im[b]; }
    }
    fft(re, im, true);
    for (let i = 0; i < N; i++) { const j = off + i + N; if (j >= 0 && j < out.length) { out[j] += re[i] * win[i]; norm[j] += win[i] * win[i]; } }
  }
  const y = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) { const n = norm[i + N]; y[i] = n > 1e-6 ? out[i + N] / n : x[i]; }
  return y;
}

/* ---------------- de-esser ---------------- */
/** Softens sharp s/sh sounds: the band above 4.5 kHz is turned down while it is too strong (amount 0..1). */
export function deEss(x: Float32Array, amount: number): void {
  if (amount <= 0) return;
  const high = new Float32Array(x);
  const c = coef({ type: 'hp', f: 4500, q: 0.707 });
  biquad(high, c);
  // envelopes: sibilant band vs full signal (5 ms attack, 60 ms release)
  const at = Math.exp(-1 / (0.002 * SR)), rl = Math.exp(-1 / (0.06 * SR));
  let eh = 0, ef = 0, g = 1;
  const maxCut = 1 - Math.pow(10, (-12 * amount) / 20);
  for (let i = 0; i < x.length; i++) {
    const ah = Math.abs(high[i]), af = Math.abs(x[i]);
    eh = ah > eh ? at * eh + (1 - at) * ah : rl * eh + (1 - rl) * ah;
    ef = af > ef ? at * ef + (1 - at) * af : rl * ef + (1 - rl) * af;
    const ratio = eh / (ef + 1e-9); // near 1 = mostly hiss/sibilance
    let target = 1;
    if (ratio > 0.45 && eh > 0.01) target = 1 - maxCut * Math.min(1, (ratio - 0.45) / 0.35);
    g = target < g ? 0.6 * g + 0.4 * target : 0.995 * g + 0.005 * target;
    x[i] = x[i] - high[i] + high[i] * g;
  }
}

/* ---------------- saturation ---------------- */
export function saturate(x: Float32Array, drive: number): void {
  if (drive <= 0) return;
  const k = 1 + drive * 5, norm = Math.tanh(k * 0.5) / 0.5, mix = Math.min(1, drive * 1.2);
  for (let i = 0; i < x.length; i++) { const v = x[i]; x[i] = v * (1 - mix) + (Math.tanh(k * v) / norm) * mix; }
}

/* ---------------- leveler + breath/gap control ---------------- */
/** Evens out loud and soft parts (3:1 above the speech level - 8 dB) and turns down quiet gaps
 *  (breaths, lip noise) by breathDb. Same gain on every channel. */
export function level(ch: Float32Array[], on: boolean, breathDb: number): void {
  if (!on && breathDb <= 0) return;
  const mono = monoOf(ch);
  const hop = 48; // 1 ms
  const L = levelDb(mono, hop, 480);
  const sp = speechLevel(mono);
  const thr = sp - 8, ratio = 3;
  const gapThr = sp - 26;
  const gdb = new Float32Array(L.length);
  let hold = 0;
  for (let k = 0; k < L.length; k++) {
    let g = 0;
    if (on && L[k] > thr) g -= (L[k] - thr) * (1 - 1 / ratio);
    if (breathDb > 0) {
      if (L[k] > gapThr) hold = 120; // keep word endings for 120 ms
      else if (hold > 0) hold--;
      if (hold <= 0 && L[k] > -80) g -= breathDb;
    }
    gdb[k] = g;
  }
  // smooth: fast attack (gain down) 5 ms, release 120 ms
  const sm = new Float32Array(L.length);
  let s = 0;
  const atk = Math.exp(-1 / 5), rel = Math.exp(-1 / 120);
  for (let k = 0; k < L.length; k++) {
    const t = gdb[k];
    s = t < s ? atk * s + (1 - atk) * t : rel * s + (1 - rel) * t;
    sm[k] = s;
  }
  const makeup = on ? (sp - thr) * (1 - 1 / ratio) * 0.5 : 0;
  for (const c of ch) {
    for (let i = 0; i < c.length; i++) {
      const k = i / hop, k0 = Math.floor(k), k1 = Math.min(sm.length - 1, k0 + 1), f = k - k0;
      const db = sm[k0] * (1 - f) + sm[k1] * f + makeup;
      c[i] *= Math.pow(10, db / 20);
    }
  }
}

/* ---------------- silence shortener ---------------- */
/** Shortens pauses longer than maxPause seconds down to keepPause seconds. Returns new channels. */
export function shortenSilence(ch: Float32Array[], maxPause: number, keepPause: number): Float32Array[] {
  const mono = monoOf(ch);
  const hop = 480;
  const L = levelDb(mono, hop, 960);
  const thr = speechLevel(mono) - 30;
  const cuts: [number, number][] = [];
  let start = -1;
  for (let k = 0; k <= L.length; k++) {
    const quiet = k < L.length && L[k] < thr;
    if (quiet && start < 0) start = k;
    if (!quiet && start >= 0) {
      const len = (k - start) * hop;
      if (len > maxPause * SR) {
        const keep = Math.floor((keepPause * SR) / 2);
        cuts.push([start * hop + keep, k * hop - keep]);
      }
      start = -1;
    }
  }
  if (!cuts.length) return ch;
  const xf = 480; // 10 ms crossfade at each join
  return ch.map((c) => {
    const parts: Float32Array[] = [];
    let pos = 0;
    for (const [a, b] of cuts) { parts.push(c.subarray(pos, Math.min(c.length, a + xf))); pos = Math.min(c.length, b); }
    parts.push(c.subarray(pos));
    let total = parts.reduce((n, p) => n + p.length, 0) - xf * (parts.length - 1);
    total = Math.max(total, 1);
    const out = new Float32Array(total);
    let w = 0;
    parts.forEach((p, idx) => {
      if (idx === 0) { out.set(p, 0); w = p.length; return; }
      const o = w - xf;
      for (let i = 0; i < p.length; i++) {
        if (i < xf && o + i >= 0) { const t = i / xf; out[o + i] = out[o + i] * (1 - t) + p[i] * t; }
        else if (o + i < out.length) out[o + i] = p[i];
      }
      w = o + p.length;
    });
    return out;
  });
}

/* ---------------- manual clean: room tone ---------------- */
/** Finds the quietest 300 ms of the file (the room tone). */
export function findRoomTone(x: Float32Array): [number, number] {
  const len = Math.min(x.length, SR * 0.3);
  const L = levelDb(x, 2400, len);
  let best = 0;
  for (let k = 0; k < L.length; k++) if (L[k] < L[best] && k * 2400 + len < x.length) best = k;
  const a = Math.max(0, best * 2400 + 1200 - (len >> 1));
  return [a, Math.min(x.length, a + len)];
}

/** Replaces [a,b) with room tone, with 8 ms fades at both ends. */
export function fillRoomTone(ch: Float32Array[], a: number, b: number, tone: [number, number]): void {
  const fade = 384;
  const tl = tone[1] - tone[0];
  if (tl < 64) return;
  for (const c of ch) {
    for (let i = a; i < b && i < c.length; i++) {
      const src = c[tone[0] + ((i - a) % tl)];
      const t = Math.min(1, (i - a) / fade, (b - 1 - i) / fade);
      c[i] = c[i] * (1 - t) + src * t;
    }
  }
}

/* ---------------- loudness (EBU R128 / ITU BS.1770) ---------------- */
const KW1: Coef = { b0: 1.53512485958697, b1: -2.69169618940638, b2: 1.19839281085285, a1: -1.69065929318241, a2: 0.73248077421585 };
const KW2: Coef = { b0: 1, b1: -2, b2: 1, a1: -1.99004745483398, a2: 0.99007225036621 };

/** Integrated loudness in LUFS (48 kHz input). */
export function lufs(ch: Float32Array[]): number {
  const blk = SR * 0.4, step = SR * 0.1;
  const n = ch[0].length;
  if (n < blk) return -70;
  const pw: Float64Array[] = ch.map((c) => {
    const k = new Float32Array(c);
    biquad(k, KW1); biquad(k, KW2);
    const sq = new Float64Array(k.length + 1);
    for (let i = 0; i < k.length; i++) sq[i + 1] = sq[i] + k[i] * k[i];
    return sq;
  });
  const blocks: number[] = [];
  for (let s = 0; s + blk <= n; s += step) {
    let z = 0;
    for (const sq of pw) z += (sq[s + blk] - sq[s]) / blk;
    blocks.push(z);
  }
  const L = (z: number) => -0.691 + 10 * Math.log10(z + 1e-15);
  const abs = blocks.filter((z) => L(z) > -70);
  if (!abs.length) return -70;
  const meanAbs = abs.reduce((a, b) => a + b, 0) / abs.length;
  const rel = L(meanAbs) - 10;
  const g = abs.filter((z) => L(z) > rel);
  return L(g.reduce((a, b) => a + b, 0) / Math.max(1, g.length));
}

/* ---------------- true peak + limiter ---------------- */
const TP_TAPS = 6;
const TP_K: Float64Array[] = [0.25, 0.5, 0.75].map((f) => {
  const k = new Float64Array(TP_TAPS * 2);
  for (let j = -TP_TAPS + 1; j <= TP_TAPS; j++) {
    const t = j - f; // distance from the in-between point
    const sinc = Math.abs(t) < 1e-9 ? 1 : Math.sin(Math.PI * t) / (Math.PI * t);
    const w = 0.5 + 0.5 * Math.cos((Math.PI * t) / (TP_TAPS + 0.5));
    k[j + TP_TAPS - 1] = sinc * w;
  }
  return k;
});

/** Peak between samples n and n+1 (4x oversampled estimate). Only worth it for loud samples. */
function interPeak(x: Float32Array, n: number): number {
  let m = Math.abs(x[n]);
  for (const k of TP_K) {
    let s = 0;
    for (let j = -TP_TAPS + 1; j <= TP_TAPS; j++) { const idx = n + j; if (idx >= 0 && idx < x.length) s += x[idx] * k[j + TP_TAPS - 1]; }
    m = Math.max(m, Math.abs(s));
  }
  return m;
}

export function truePeak(ch: Float32Array[]): number {
  let m = 0;
  for (const c of ch) {
    let sp = 0;
    for (let i = 0; i < c.length; i++) sp = Math.max(sp, Math.abs(c[i]));
    const gate = sp * 0.7;
    for (let i = 0; i < c.length; i++) if (Math.abs(c[i]) > gate || (i + 1 < c.length && Math.abs(c[i + 1]) > gate)) m = Math.max(m, interPeak(c, i));
  }
  return m;
}

/** Look-ahead limiter: keeps the (true) peak under ceilDb. Same gain on every channel. */
export function limit(ch: Float32Array[], ceilDb: number): void {
  const ceil = dbToGain(ceilDb);
  const n = ch[0].length;
  const req = new Float32Array(n).fill(1);
  for (const c of ch) {
    for (let i = 0; i < n; i++) {
      const a = Math.abs(c[i]);
      if (a < ceil * 0.6) continue;
      const p = interPeak(c, i);
      if (p > ceil) req[i] = Math.min(req[i], ceil / p);
    }
  }
  const L = 240; // 5 ms look-ahead
  // min over the last L samples
  const m = new Float32Array(n);
  const dq: number[] = [];
  let head = 0;
  for (let i = 0; i < n; i++) {
    while (dq.length > head && req[dq[dq.length - 1]] >= req[i]) dq.pop();
    dq.push(i);
    if (dq[head] <= i - L) head++;
    m[i] = req[dq[head]];
    if (head > 4096) { dq.splice(0, head); head = 0; }
  }
  // average of m over the next L samples (so the gain is already down when the peak comes)
  const g = new Float32Array(n);
  let s = 0;
  for (let i = n - 1; i >= 0; i--) {
    s += m[i];
    if (i + L < n) s -= m[i + L];
    g[i] = s / Math.min(L, n - i);
  }
  // slow release
  const rel = 1 - Math.exp(-1 / (0.04 * SR));
  let r = 1;
  for (let i = 0; i < n; i++) { r = g[i] < r ? g[i] : r + (g[i] - r) * rel; g[i] = Math.min(r, g[i]); }
  for (const c of ch) for (let i = 0; i < n; i++) { const v = c[i] * g[i]; c[i] = v > ceil ? ceil : v < -ceil ? -ceil : v; }
}

/** Sets the loudness to target LUFS and keeps the true peak under ceilDb. Returns final LUFS. */
export function normalize(ch: Float32Array[], target: number, ceilDb: number): number {
  for (let pass = 0; pass < 5; pass++) {
    const now = lufs(ch);
    if (now <= -69) return now;
    if (pass > 0 && Math.abs(target - now) < 0.2) return now;
    const g = dbToGain(target - now);
    for (const c of ch) for (let i = 0; i < c.length; i++) c[i] *= g;
    limit(ch, ceilDb);
  }
  return lufs(ch);
}

/* ---------------- fades ---------------- */
export function fades(ch: Float32Array[], inSec: number, outSec: number): void {
  for (const c of ch) {
    const fi = Math.min(c.length, Math.round(inSec * SR)), fo = Math.min(c.length, Math.round(outSec * SR));
    for (let i = 0; i < fi; i++) c[i] *= Math.sin((Math.PI / 2) * (i / fi)) ** 2;
    for (let i = 0; i < fo; i++) c[c.length - 1 - i] *= Math.sin((Math.PI / 2) * (i / fo)) ** 2;
  }
}
