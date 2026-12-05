/// <reference lib="webworker" />
/* Runs the whole clean-up off the page so the screen never freezes. */
import * as D from './dsp';
import { eqBands, type Engine, type Settings } from './settings';

export type Region = [number, number]; // seconds on the source timeline

export type ToWorker =
  | { type: 'load'; id: number; channels: Float32Array[] }
  | { type: 'render'; id: number; settings: Settings; regions: Region[] }
  | { type: 'warm'; id: number; engine: Engine };

export interface RenderStats { lufs: number; peakDb: number; srcLufs: number; clicks: number[]; seconds: number; engineUsed: Engine | 'none'; fallback?: boolean }
export type FromWorker =
  | { type: 'progress'; id: number; stage: 'model' | 'noise' | 'polish'; p: number }
  | { type: 'done'; id: number; out: Float32Array[]; stats: RenderStats }
  | { type: 'error'; id: number; message: string };

const post = (m: FromWorker, t?: Transferable[]) => (self as unknown as DedicatedWorkerGlobalScope).postMessage(m, t ?? []);

let src: Float32Array[] = [];
let srcLufs = -70;
const wet = new Map<Engine, Float32Array[]>();
let proFailed = false;

/* ---------- noise engines ---------- */
interface Denoiser { frame: number; process: (f: Float32Array) => void; scale: number; free: () => void }

let rnnoiseMod: Promise<typeof import('@shiguredo/rnnoise-wasm')> | null = null;
async function fastEngine(): Promise<() => Denoiser> {
  rnnoiseMod ??= import('@shiguredo/rnnoise-wasm');
  const { Rnnoise } = await rnnoiseMod;
  const r = await Rnnoise.load();
  return () => { const st = r.createDenoiseState(); return { frame: r.frameSize, scale: 32768, process: (f) => { st.processFrame(f); }, free: () => st.destroy() }; };
}

let dfnReady: Promise<typeof import('../vendor/dfn/denoise_voice_core.js')> | null = null;
async function proEngine(onModel: (p: number) => void): Promise<() => Denoiser> {
  dfnReady ??= (async () => {
    const mod = await import('../vendor/dfn/denoise_voice_core.js');
    const url = new URL('../vendor/dfn/denoise_voice_core_bg.wasm', import.meta.url);
    // download with progress (about 18 MB, once; the browser keeps it in its cache)
    const res = await fetch(url);
    if (!res.ok || !res.body) throw new Error('model download failed');
    const total = Number(res.headers.get('content-length')) || 18_250_000;
    const reader = res.body.getReader();
    const parts: Uint8Array[] = [];
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value); got += value.length;
      onModel(Math.min(0.99, got / total));
    }
    const bytes = new Uint8Array(got);
    let o = 0;
    for (const p of parts) { bytes.set(p, o); o += p.length; }
    await mod.default({ module_or_path: bytes });
    return mod;
  })();
  const mod = await dfnReady;
  onModel(1);
  return () => {
    const w = new mod.VoiceClarityWasm();
    w.set_attenuation_limit_db(100);
    w.set_presence_gain_db(0);
    return { frame: w.frame_size, scale: 1, process: (f) => w.process(f), free: () => w.free() };
  };
}

async function denoise(engine: Engine, id: number): Promise<Float32Array[]> {
  const cached = wet.get(engine);
  if (cached) return cached;
  const make = engine === 'pro'
    ? await proEngine((p) => post({ type: 'progress', id, stage: 'model', p }))
    : await fastEngine();
  const total = src.length * src[0].length;
  let doneSamples = 0, lastPost = 0;
  const out = src.map((x) => {
    const dn = make();
    const y = new Float32Array(x.length);
    const f = new Float32Array(dn.frame);
    for (let i = 0; i < x.length; i += dn.frame) {
      f.fill(0);
      const n = Math.min(dn.frame, x.length - i);
      for (let j = 0; j < n; j++) f[j] = x[i + j] * dn.scale;
      dn.process(f);
      for (let j = 0; j < n; j++) y[i + j] = f[j] / dn.scale;
      doneSamples += n;
      if (doneSamples - lastPost > total / 100) { lastPost = doneSamples; post({ type: 'progress', id, stage: 'noise', p: doneSamples / total }); }
    }
    dn.free();
    // line the cleaned copy up with the original (the engines add a few ms of delay)
    return D.shiftLeft(y, D.findLag(x, y));
  });
  wet.set(engine, out);
  return out;
}

/* ---------- the full chain ---------- */
async function render(id: number, s: Settings, regions: Region[]) {
  let engineUsed: Engine | 'none' = 'none';
  let fallback = false;
  let ch: Float32Array[];
  if (s.noise && s.strength > 0) {
    let w: Float32Array[];
    let eng: Engine = s.engine;
    if (eng === 'pro' && proFailed) { eng = 'fast'; fallback = true; }
    try { w = await denoise(eng, id); }
    catch (e) {
      if (eng !== 'pro') throw e;
      console.warn('AI Pro engine failed, using Fast', e);
      proFailed = true; fallback = true; eng = 'fast';
      w = await denoise('fast', id);
    }
    engineUsed = eng;
    const k = s.strength;
    ch = src.map((x, c) => { const y = new Float32Array(x.length); const wc = w[c]; for (let i = 0; i < x.length; i++) y[i] = x[i] * (1 - k) + wc[i] * k; return y; });
  } else ch = D.copyChannels(src);
  post({ type: 'progress', id, stage: 'polish', p: 0.1 });

  if (s.hum) for (const c of ch) D.removeHum(c, s.hum);
  if (regions.length) {
    const tone = D.findRoomTone(D.monoOf(ch));
    for (const [a, b] of regions) D.fillRoomTone(ch, Math.round(a * D.SR), Math.round(b * D.SR), tone);
  }
  let clicks = s.clicks ? D.removeClicks(ch, s.clickSens, s.clickSize) : [];
  post({ type: 'progress', id, stage: 'polish', p: 0.3 });
  if (s.echo > 0) ch = ch.map((c) => D.reduceEcho(c, s.echo));
  post({ type: 'progress', id, stage: 'polish', p: 0.5 });
  const bands = eqBands(s);
  for (const c of ch) for (const b of bands) D.biquad(c, D.coef(b));
  if (s.deEss) for (const c of ch) D.deEss(c, s.deEssAmt);
  if (s.saturation) for (const c of ch) D.saturate(c, s.drive);
  D.level(ch, s.leveler, s.breath);
  post({ type: 'progress', id, stage: 'polish', p: 0.7 });
  if (s.mono && ch.length > 1) ch = [D.monoOf(ch)];

  // trim, then shorten pauses (both change the length)
  const a = Math.min(ch[0].length - 1, Math.round(s.trimStart * D.SR));
  const b = Math.max(a + 1, ch[0].length - Math.round(s.trimEnd * D.SR));
  if (a > 0 || b < ch[0].length) { ch = ch.map((c) => c.slice(a, b)); clicks = clicks.map((x) => x - a).filter((x) => x >= 0 && x < b - a); }
  if (s.shorten) { ch = D.shortenSilence(ch, s.maxPause, s.keepPause); clicks = []; }

  const l = D.normalize(ch, s.target, s.ceiling);
  D.fades(ch, s.fadeIn, s.fadeOut);
  const peak = D.truePeak(ch);
  post({ type: 'progress', id, stage: 'polish', p: 1 });
  const stats: RenderStats = { lufs: l, peakDb: D.gainToDb(peak), srcLufs, clicks: clicks.map((x) => x / D.SR), seconds: ch[0].length / D.SR, engineUsed, fallback };
  post({ type: 'done', id, out: ch, stats }, ch.map((c) => c.buffer));
}

self.onmessage = async (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  try {
    if (m.type === 'load') {
      src = m.channels; wet.clear();
      srcLufs = D.lufs(src);
      post({ type: 'progress', id: m.id, stage: 'polish', p: 0 });
    } else if (m.type === 'render') await render(m.id, m.settings, m.regions);
    else if (m.type === 'warm') {
      if (m.engine === 'pro') await proEngine((p) => post({ type: 'progress', id: m.id, stage: 'model', p }));
      else await fastEngine();
    }
  } catch (err) {
    post({ type: 'error', id: m.id, message: err instanceof Error ? err.message : String(err) });
  }
};
