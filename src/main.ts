/* Vynoriq voice studio — the page (3D studio console). */
import { btn, download, fmtTime, h, icon, on, pickFiles, store, toast, toastHost, type Kid } from './kit/kit';
import './style.css';
import { getLang, setLang, t, type Key, type Lang } from './i18n';
import { DEFAULTS, PRESETS, BAND_FREQS, eqBands, fromCode, sanitize, toCode, type Settings, type Format } from './engine/settings';
import { responseDb, dbToGain } from './engine/dsp';
import type { FromWorker, Region, RenderStats, ToWorker } from './engine/engine.worker';
import { ACCEPT, decodeFile, encodeAudio, encodeVideo, isVideoFile, type Loaded } from './media';
import { Player } from './player';
import { View } from './view';
import { fader, knob, led } from './ui/knob';
import { Orb, VU } from './ui/meters';

/** App name shown in the header and the console plate. */
export const APP_NAME = 'Vynoriq Wave';
const OUT_TAG = 'clean';

/* ---------------- state ---------------- */
const K = (k: string) => `vyn-voice.${k}`;
let S: Settings = sanitize(store.json(K('settings.v1'), DEFAULTS));
let mode: 'simple' | 'pro' = store.get(K('mode')) === 'pro' ? 'pro' : 'simple';
setLang((store.get(K('lang')) as Lang) || (navigator.language?.startsWith('ur') ? 'ur' : 'en'));
let file: Loaded | null = null;
let regions: Region[] = [];
let out: Float32Array[] | null = null;
let stats: RenderStats | null = null;
let manual = false;
let busy = false;
let rendering = false;
let progress: { label: string; p: number } | null = null;
const history: { s: Settings; r: Region[] }[] = [];
let hIndex = -1;
type UserPreset = { name: string; s: Settings };
let userPresets: UserPreset[] = store.json<UserPreset[]>(K('presets.v1'), []);
const batch: { file: File; state: 'wait' | 'work' | 'done' | 'fail'; note?: string }[] = [];

const player = new Player();
const viewRegions = () => regions.map(([a, b]) => [a - S.trimStart, b - S.trimStart] as [number, number]);
const view = new View({
  time: () => player.time,
  seek: (x) => { player.seek(x); view.draw(); },
  manual: () => manual,
  regions: () => viewRegions(),
  addRegion: (a, b) => { regions = [...regions, [a + S.trimStart, b + S.trimStart] as Region].sort((x, y) => x[0] - y[0]); commit(); },
  removeRegionAt: (x) => {
    const tt = x + S.trimStart;
    const i = regions.findIndex(([a, b]) => tt >= a && tt <= b);
    if (i < 0) return false;
    regions = regions.filter((_, j) => j !== i); commit(); return true;
  },
});
const orb = new Orb();
const vuIn = new VU('IN', 'amber');
const vuOut = new VU('OUT', 'cyan');

/* ---------------- worker ---------------- */
let worker: Worker = makeWorker();
let jobId = 0;
let waiters = new Map<number, { res: (v: { out: Float32Array[]; stats: RenderStats }) => void; rej: (e: Error) => void; onP?: (m: FromWorker & { type: 'progress' }) => void }>();
function makeWorker() {
  const w = new Worker(new URL('./engine/engine.worker.ts', import.meta.url), { type: 'module' });
  w.onmessage = (e: MessageEvent<FromWorker>) => {
    const m = e.data;
    if (m.type === 'model') { if (!rendering && file) setProgress(t('pModel'), m.p); return; }
    if (m.type === 'proReady' || m.type === 'proFailed') {
      if (!rendering) setProgress(null);
      if (file && S.engine === 'pro' && S.noise) schedule(0); // swap in the AI Pro sound (or show the fallback note)
      return;
    }
    const wt = waiters.get(m.id);
    if (!wt) return;
    if (m.type === 'progress') wt.onP?.(m);
    else if (m.type === 'done') { waiters.delete(m.id); wt.res({ out: m.out, stats: m.stats }); }
    else { waiters.delete(m.id); wt.rej(new Error(m.message)); }
  };
  return w;
}
function call(w: Worker, msg: ToWorker, onP?: (m: FromWorker & { type: 'progress' }) => void, transfer: Transferable[] = []) {
  return new Promise<{ out: Float32Array[]; stats: RenderStats }>((res, rej) => { waiters.set(msg.id, { res, rej, onP }); w.postMessage(msg, transfer); });
}
function load(w: Worker, channels: Float32Array[], transfer: boolean) {
  return new Promise<void>((res) => {
    const id = ++jobId;
    waiters.set(id, { res: () => res(), rej: () => res(), onP: () => { waiters.delete(id); res(); } });
    w.postMessage({ type: 'load', id, channels } satisfies ToWorker, transfer ? channels.map((c) => c.buffer) : []);
  });
}
const stageLabel = (s: 'model' | 'noise' | 'polish'): string => t(s === 'model' ? 'pModel' : s === 'noise' ? 'pNoise' : 'pPolish');

/* ---------------- render ---------------- */
let renderTimer = 0;
let latest = 0;
let pending = false;
let proNoteShown = false;
function schedule(delay = 120) { clearTimeout(renderTimer); pending = true; renderTimer = window.setTimeout(() => void render(), delay); }
async function render() {
  pending = false;
  if (!file) return;
  const id = ++jobId;
  latest = id;
  rendering = true;
  // Quick re-renders (a knob turn) finish fast: only show the bar if it takes a moment, so it doesn't flash.
  const showAt = performance.now() + (out ? 300 : 0);
  if (!out) setProgress(t('pPolish'), 0.02);
  try {
    const r = await call(worker, { type: 'render', id, settings: S, regions }, (m) => { if (latest === id && performance.now() >= showAt) setProgress(stageLabel(m.stage), m.p); });
    if (latest !== id) return;
    out = r.out; stats = r.stats;
    if (stats.fallback && S.engine === 'pro') toast(t('fallback'), 'bad');
    if (stats.proPending && !proNoteShown) { proNoteShown = true; toast(t('proLater')); }
    player.beforeGain = Math.min(4, dbToGain(stats.lufs - stats.srcLufs));
    player.beforeOffset = S.trimStart;
    player.setAfter(out);
    view.clicks = stats.clicks;
    view.setData(out[0], file.channels[0], player.beforeGain, S.trimStart);
  } catch (e) {
    if (latest !== id) return;
    toast(`${t('eGeneric')} ${(e as Error).message}`, 'bad');
  }
  if (latest !== id) return;
  rendering = false; setProgress(null); paintStats(); paintDownload();
}

/* ---------------- history ---------------- */
function commit(delay = 120) {
  history.splice(hIndex + 1);
  history.push({ s: structuredClone(S), r: regions.slice() });
  if (history.length > 80) history.shift();
  hIndex = history.length - 1;
  paintUndo();
  schedule(delay);
}
function undo() { if (hIndex > 0) { hIndex--; restore(); } }
function redo() { if (hIndex < history.length - 1) { hIndex++; restore(); } }
function restore() { const x = history[hIndex]; S = structuredClone(x.s); regions = x.r.slice(); rebuildControls(); paintUndo(); schedule(60); }

/* ---------------- loading files ---------------- */
async function openFiles(files: File[]) {
  if (!files.length) return;
  if (files.length > 1) { for (const f of files) batch.push({ file: f, state: 'wait' }); paintBatch(); toast(`${files.length} → ${t('batch')}`); document.querySelector('.st-batch')?.scrollIntoView({ behavior: 'smooth' }); return; }
  const f = files[0];
  player.stop();
  busy = true; setProgress(t('pRead'), 0.02);
  try {
    const L = await decodeFile(f, (p) => setProgress(t('pRead'), p));
    file = L; regions = []; out = null; stats = null; manual = false;
    if (L.isVideo && S.shorten) S.shorten = false;
    worker.terminate(); waiters = new Map(); worker = makeWorker();
    await load(worker, L.channels.map((c) => c.slice()), true);
    player.setBefore(L.channels);
    history.length = 0; hIndex = -1;
    busy = false;
    build();
    commit(0);
    document.querySelector('.st-console')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (e) {
    busy = false; setProgress(null);
    const k = ({ toobig: 'eToobig', noaudio: 'eNoaudio', unreadable: 'eUnreadable', tooshort: 'eTooshort' } as Record<string, Key>)[(e as Error).message];
    toast(k ? t(k) : `${t('eGeneric')} ${(e as Error).message}`, 'bad');
  }
}

/* ---------------- recording ---------------- */
let rec: { mr: MediaRecorder; stream: MediaStream; t0: number; an: AnalyserNode; ctx: AudioContext } | null = null;
async function toggleRecord() {
  if (rec) { rec.mr.stop(); return; }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { noiseSuppression: false, echoCancellation: false, autoGainControl: false, channelCount: 1 } });
    const ctx = new AudioContext();
    const an = ctx.createAnalyser(); an.fftSize = 2048;
    ctx.createMediaStreamSource(stream).connect(an);
    const mr = new MediaRecorder(stream);
    const parts: Blob[] = [];
    mr.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
    mr.onstop = () => {
      stream.getTracks().forEach((x) => x.stop()); void ctx.close();
      rec = null; build();
      const type = mr.mimeType || 'audio/webm';
      const ext = type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm';
      const d = new Date(), p = (n: number) => String(n).padStart(2, '0');
      void openFiles([new File(parts, `recording-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.${ext}`, { type })]);
    };
    mr.start(500);
    rec = { mr, stream, t0: performance.now(), an, ctx };
    build();
  } catch { toast(t('eMic'), 'bad'); }
}

/* ---------------- saving ---------------- */
const outName = (base: string, ext: string) => `${base}-${OUT_TAG}.${ext}`;
async function save(kind: 'audio' | 'video') {
  if (!file || !out || busy) return;
  busy = true; paintDownload();
  try {
    // a knob may have just moved: save the newest sound, not the one before it
    while (pending || rendering) await new Promise((r) => setTimeout(r, 80));
    if (!file || !out) return;
    setProgress(t('pSave'), 0.05);
    if (kind === 'video') {
      const blob = await encodeVideo(file.file, out, S.mp3Kbps, (p) => setProgress(t('pSave'), p));
      download(blob, outName(file.base, 'mp4'));
    } else {
      const r = await encodeAudio(out, S.format, S.mp3Kbps);
      download(r.blob, outName(file.base, r.ext));
    }
  } catch (e) {
    const m = (e as Error).message;
    toast(m === 'noaac' ? t('eNoaac') : `${t('eGeneric')} ${m}`, 'bad');
  } finally { busy = false; setProgress(null); paintDownload(); }
}

/* ---------------- batch ---------------- */
async function runBatch() {
  if (!batch.length || busy) return;
  const { zipSync } = await import('fflate');
  const files: Record<string, [Uint8Array, { level: 0 }]> = {};
  const bw = makeWorker();
  busy = true; paintBatch();
  const used = new Set<string>();
  for (const item of batch) {
    if (item.state === 'done') continue;
    item.state = 'work'; item.note = ''; paintBatch();
    try {
      const L = await decodeFile(item.file, (p) => { item.note = `${t('pRead')} ${Math.round(p * 100)}%`; paintBatch(); });
      const s: Settings = { ...S, shorten: L.isVideo ? false : S.shorten };
      await load(bw, L.channels, true);
      const r = await call(bw, { type: 'render', id: ++jobId, settings: s, regions: [] }, (m) => { item.note = `${stageLabel(m.stage)} ${Math.round(m.p * 100)}%`; paintBatch(); });
      let blob: Blob, ext: string;
      if (L.isVideo) { blob = await encodeVideo(item.file, r.out, S.mp3Kbps, (p) => { item.note = `${t('pSave')} ${Math.round(p * 100)}%`; paintBatch(); }); ext = 'mp4'; }
      else { const e = await encodeAudio(r.out, S.format, S.mp3Kbps); blob = e.blob; ext = e.ext; }
      let name = outName(L.base, ext), n = 2;
      while (used.has(name)) name = outName(`${L.base}-${n++}`, ext);
      used.add(name);
      files[name] = [new Uint8Array(await blob.arrayBuffer()), { level: 0 }];
      item.state = 'done'; item.note = `${r.stats.lufs.toFixed(1)} LUFS · ${name}`;
    } catch (e) { item.state = 'fail'; item.note = (e as Error).message; }
    paintBatch();
  }
  bw.terminate();
  busy = false; paintBatch();
  const names = Object.keys(files);
  if (names.length === 1) download(new Blob([files[names[0]][0] as Uint8Array<ArrayBuffer>]), names[0]);
  else if (names.length) download(new Blob([zipSync(files) as Uint8Array<ArrayBuffer>], { type: 'application/zip' }), `voice-clean-${names.length}-files.zip`);
}

/* ---------------- building blocks ---------------- */
const T = (k: Key) => t(k);
const pct = (v: number) => `${Math.round(v * 100)}%`;
const db = (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(1)} dB`;
const sec = (v: number) => `${v.toFixed(1)} s`;
function set<K2 extends keyof Settings>(k: K2, v: Settings[K2], rebuild = true) {
  S = { ...S, [k]: v };
  if (rebuild) rebuildControls(); else paintEq();
  commit();
}
/** a row of lit buttons where exactly one is on */
function selector<V extends string | number>(opts: [V, string][], cur: V, setv: (v: V) => void, cls = ''): HTMLElement {
  return h('div', { class: `st-sel ${cls}`, role: 'group' }, ...opts.map(([v, l]) =>
    on(h('button', { type: 'button', class: `st-selb${v === cur ? ' on' : ''}`, 'aria-pressed': String(v === cur) }, h('i', { 'aria-hidden': 'true' }), l), 'click', () => setv(v))));
}
function module(n: string, title: string, cls: string, ...kids: Kid[]): HTMLElement {
  return h('section', { class: `st-mod ${cls}` },
    h('header', { class: 'st-mh' }, h('span', { class: 'st-mn' }, n), h('h2', {}, title), h('span', { class: 'st-mled', 'aria-hidden': 'true' })),
    h('div', { class: 'st-mb' }, ...kids));
}
const knobs = (...k: (HTMLElement | null | false)[]) => h('div', { class: 'st-knobs' }, ...k);
const leds = (...k: (HTMLElement | null | false)[]) => h('div', { class: 'st-leds' }, ...k);
const hint = (k: Key) => h('p', { class: 'st-hint' }, T(k));

/* ---------------- EQ screen ---------------- */
const eqCanvas = h('canvas', { class: 'st-eq', 'aria-hidden': 'true' }) as HTMLCanvasElement;
function paintEq() {
  const c = eqCanvas, dpr = Math.min(2, devicePixelRatio || 1);
  const W = Math.round((c.clientWidth || 300) * dpr), H = Math.round((c.clientHeight || 96) * dpr);
  c.width = W; c.height = H;
  const g = c.getContext('2d')!;
  g.clearRect(0, 0, W, H);
  g.strokeStyle = 'rgba(63,245,236,.08)'; g.lineWidth = 1;
  for (let i = 1; i < 10; i++) { g.beginPath(); g.moveTo((i / 10) * W, 0); g.lineTo((i / 10) * W, H); g.stroke(); }
  for (let i = 1; i < 4; i++) { g.beginPath(); g.moveTo(0, (i / 4) * H); g.lineTo(W, (i / 4) * H); g.stroke(); }
  g.fillStyle = 'rgba(63,245,236,.45)'; g.font = `${9 * dpr}px "JetBrains Mono", monospace`;
  for (const [f, l] of [[100, '100'], [1000, '1k'], [10000, '10k']] as const) g.fillText(l, (Math.log10(f / 20) / 3) * W + 3 * dpr, H - 4 * dpr);
  const bands = eqBands(S);
  const pts: [number, number][] = [];
  for (let x = 0; x <= W; x += 2) {
    const f = 20 * Math.pow(1000, x / W);
    pts.push([x, H / 2 - (Math.max(-18, Math.min(18, responseDb(bands, f))) / 18) * (H / 2 - 6)]);
  }
  const fill = g.createLinearGradient(0, 0, 0, H); fill.addColorStop(0, 'rgba(63,245,236,.28)'); fill.addColorStop(1, 'rgba(161,132,255,.02)');
  g.beginPath(); g.moveTo(0, H); pts.forEach(([x, y]) => g.lineTo(x, y)); g.lineTo(W, H); g.closePath(); g.fillStyle = fill; g.fill();
  const line = g.createLinearGradient(0, 0, W, 0); line.addColorStop(0, '#3ff5ec'); line.addColorStop(1, '#a184ff');
  g.save(); g.shadowColor = '#3ff5ec'; g.shadowBlur = 10 * dpr;
  g.beginPath(); pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.strokeStyle = line; g.lineWidth = 2.2 * dpr; g.stroke(); g.restore();
}

/* ---------------- control rack ---------------- */
const rackHost = h('div', { class: 'st-rack' });
const dlHost = h('div', { class: 'st-dl' });
function rebuildControls() {
  const pro = mode === 'pro';
  const isVid = !!file?.isVideo;
  const lang = getLang();

  const m1 = module('01', T('s1'), 'm-clean',
    knobs(
      knob({ label: T('noise'), value: S.strength, min: 0, max: 1, step: 0.01, fmt: pct, reset: 0.85, size: 'lg', disabled: !S.noise, onChange: (v) => set('strength', v, false) }),
      knob({ label: T('echo'), value: S.echo, min: 0, max: 1, step: 0.05, fmt: (v) => (v ? pct(v) : T('off')), onChange: (v) => set('echo', v, false) }),
      pro ? knob({ label: T('sens'), value: S.clickSens, min: 0, max: 1, step: 0.05, fmt: pct, reset: 0.5, size: 'sm', disabled: !S.clicks, onChange: (v) => set('clickSens', v, false) }) : null),
    leds(led(T('noise'), S.noise, (v) => set('noise', v)), led(T('clicks'), S.clicks, (v) => set('clicks', v)),
      pro ? led(T('large'), S.clickSize === 'large', (v) => set('clickSize', v ? 'large' : 'small'), { disabled: !S.clicks, color: 'amber' }) : null),
    h('div', { class: 'st-lab' }, T('engine')),
    selector([['pro', T('aiPro')], ['fast', T('fast')]], S.engine, (v) => set('engine', v)),
    pro ? hint('engineHint') : null,
    h('div', { class: 'st-lab' }, T('hum')),
    selector<0 | 50 | 60>([[0, T('off')], [50, '50 Hz'], [60, '60 Hz']], S.hum, (v) => set('hum', v)),
    pro ? hint('humHint') : null,
  );

  const idx = Math.max(0, PRESETS.findIndex((p) => p.id === S.preset));
  const cur = PRESETS[idx];
  const step = (d: number) => set('preset', PRESETS[(idx + d + PRESETS.length) % PRESETS.length].id);
  const m2 = module('02', T('s2'), 'm-voice',
    h('div', { class: 'st-lab' }, T('preset')),
    h('div', { class: 'st-lcdsel' },
      btn(icon('back', 18), () => step(-1), 'st-arrow', { 'aria-label': 'Previous' }),
      h('div', { class: 'st-lcd big' }, h('b', {}, lang === 'ur' ? cur.ur : cur.en), h('small', {}, `${String(idx + 1).padStart(2, '0')}/${PRESETS.length}`)),
      btn(h('span', { class: 'flip' }, icon('back', 18)), () => step(1), 'st-arrow', { 'aria-label': 'Next' })),
    h('p', { class: 'st-hint' }, lang === 'ur' ? cur.hint_ur : cur.hint_en),
    h('div', { class: 'st-screen-sm' }, eqCanvas),
    pro ? knobs(
      knob({ label: T('warmth'), value: S.warmth, min: -8, max: 8, step: 0.5, fmt: db, bipolar: true, size: 'sm', disabled: !S.eqOn, onChange: (v) => set('warmth', v, false) }),
      knob({ label: T('clarity'), value: S.clarity, min: -8, max: 8, step: 0.5, fmt: db, bipolar: true, size: 'sm', disabled: !S.eqOn, onChange: (v) => set('clarity', v, false) }),
      knob({ label: T('air'), value: S.air, min: -8, max: 8, step: 0.5, fmt: db, bipolar: true, size: 'sm', disabled: !S.eqOn, onChange: (v) => set('air', v, false) })) : null,
    pro ? knobs(
      knob({ label: T('deess'), value: S.deEssAmt, min: 0, max: 1, step: 0.05, fmt: pct, reset: 0.5, size: 'sm', disabled: !S.deEss, onChange: (v) => set('deEssAmt', v, false) }),
      knob({ label: T('drive'), value: S.drive, min: 0, max: 1, step: 0.05, fmt: pct, reset: 0.3, size: 'sm', disabled: !S.saturation, onChange: (v) => set('drive', v, false) })) : null,
    leds(pro ? led('EQ', S.eqOn, (v) => set('eqOn', v)) : null, led(T('lowcut'), S.lowCut, (v) => set('lowCut', v)), led(T('deess'), S.deEss, (v) => set('deEss', v)),
      pro ? led(T('sat'), S.saturation, (v) => set('saturation', v), { color: 'amber', hint: T('satHint') }) : null),
  );

  const m3 = module('03', T('s3'), 'm-dyn',
    knobs(
      knob({ label: T('breath'), value: S.breath, min: 0, max: 18, step: 1, fmt: (v) => (v ? `−${v} dB` : T('off')), reset: 6, size: 'lg', onChange: (v) => set('breath', v, false) }),
      pro || S.shorten ? knob({ label: T('maxPause'), value: S.maxPause, min: 0.3, max: 5, step: 0.1, fmt: sec, reset: 1, size: 'sm', disabled: !S.shorten || isVid, onChange: (v) => set('maxPause', v, false) }) : null,
      pro || S.shorten ? knob({ label: T('keepPause'), value: S.keepPause, min: 0.1, max: 2, step: 0.1, fmt: sec, reset: 0.5, size: 'sm', disabled: !S.shorten || isVid, onChange: (v) => set('keepPause', v, false) }) : null),
    leds(led(T('leveler'), S.leveler, (v) => set('leveler', v), { hint: T('levelerHint') }),
      led(T('shorten'), S.shorten && !isVid, (v) => set('shorten', v), { disabled: isVid, color: 'amber', hint: isVid ? T('shortenVideo') : '' })),
    isVid ? hint('shortenVideo') : pro ? hint('breathHint') : null,
  );

  const targets: [number, string][] = [[-9, 'TikTok −9'], [-11, 'Loud −11'], [-14, 'YouTube −14'], [-16, 'Podcast −16'], [-19, 'Mono −19'], [-23, 'TV −23']];
  const isPreset = targets.some(([v]) => v === S.target);
  const fmtOpts: [Format, string][] = [['mp3', 'MP3'], ['m4a', 'M4A'], ['wav16', 'WAV 16'], ['wav24', 'WAV 24']];
  const m4 = module('04', T('s4'), 'm-out',
    h('div', { class: 'st-lab' }, `${T('loud')} · LUFS`),
    selector<number>([...targets, ...(pro ? [[isPreset ? -18 : S.target, T('custom')] as [number, string]] : [])], S.target, (v) => set('target', v), 'grid'),
    pro ? knobs(
      !isPreset ? knob({ label: 'LUFS', value: S.target, min: -30, max: -6, step: 0.5, fmt: (v) => `${v}`, reset: -14, size: 'sm', onChange: (v) => set('target', v) }) : null,
      knob({ label: T('ceiling'), value: S.ceiling, min: -6, max: 0, step: 0.1, fmt: (v) => `${v.toFixed(1)} dBTP`, reset: -1, size: 'sm', onChange: (v) => set('ceiling', v, false) }),
      knob({ label: T('fadeIn'), value: S.fadeIn, min: 0, max: 10, step: 0.1, fmt: sec, size: 'sm', onChange: (v) => set('fadeIn', v, false) }),
      knob({ label: T('fadeOut'), value: S.fadeOut, min: 0, max: 10, step: 0.1, fmt: sec, size: 'sm', onChange: (v) => set('fadeOut', v, false) })) : null,
    pro ? h('div', { class: 'st-trim' },
      lcdNum(T('trimStart'), S.trimStart, (v) => set('trimStart', v, false), isVid),
      lcdNum(T('trimEnd'), S.trimEnd, (v) => set('trimEnd', v, false), isVid)) : null,
    pro ? leds(led(T('mono'), S.mono, (v) => set('mono', v))) : null,
    h('div', { class: 'st-lab' }, isVid ? `${T('format')} · ${T('dlAudio')}` : T('format')),
    selector(fmtOpts, S.format, (v) => set('format', v)),
    S.format === 'mp3' || S.format === 'm4a' || isVid ? h('div', { class: 'st-row' }, h('span', { class: 'st-lab' }, `${T('quality')} · kbps`),
      selector<number>(([[128, '128'], [192, '192'], [256, '256'], [320, '320']] as [number, string][]).filter(([v]) => S.format !== 'm4a' || v !== 320), S.mp3Kbps, (v) => set('mp3Kbps', v), 'mini')) : null,
    dlHost,
  );
  paintDownload();

  const eqMod = pro ? module('EQ', T('bands'), 'm-eq st-wide',
    h('div', { class: 'st-faders' }, ...BAND_FREQS.map((f, i) => fader(f >= 1000 ? `${f / 1000}k` : String(f), S.bands[i], -12, 12, 0.5, (v) => { const b = S.bands.slice(); b[i] = v; set('bands', b, false); }, !S.eqOn))),
    h('div', { class: 'st-row' }, btn(T('reset'), () => set('bands', BAND_FREQS.map(() => 0)), 'st-key sm'))) : null;

  rackHost.replaceChildren(h('div', { class: 'st-grid' }, m1, m2, m3, m4), eqMod ?? '', pro ? presetsUI() : '');
  requestAnimationFrame(paintEq);
}

function lcdNum(label: string, val: number, setv: (v: number) => void, disabled: boolean): HTMLElement {
  const i = h('input', { type: 'number', min: 0, max: 36000, step: 0.1, value: val, disabled, class: 'st-lcdin', 'aria-label': label }) as HTMLInputElement;
  on(i, 'change', () => { const v = Number(i.value); setv(isFinite(v) ? Math.max(0, v) : 0); });
  return h('label', { class: `st-lcdnum${disabled ? ' dis' : ''}` }, h('span', {}, label), i);
}

function paintDownload() {
  const isVid = !!file?.isVideo;
  // stays lit while a knob re-render runs (save() waits for it), so the buttons don't blink
  const ready = !!out && !busy;
  dlHost.replaceChildren(
    isVid ? btn([icon('video', 20), T('dlVideo')], () => void save('video'), 'st-go', { disabled: !ready }) : null as unknown as HTMLElement,
    btn([icon('download', 20), isVid ? T('dlAudio') : T('dl')], () => void save('audio'), isVid ? 'st-key' : 'st-go', { disabled: !ready }),
    file ? h('small', { class: 'st-fname' }, outName(file.base, S.format.startsWith('wav') ? 'wav' : S.format)) : null as unknown as HTMLElement,
  );
  for (const n of [...dlHost.childNodes]) if (!(n instanceof HTMLElement)) n.remove();
}

function presetsUI(): HTMLElement {
  const name = h('input', { class: 'st-lcdin wide', placeholder: T('saveAs'), maxlength: 40 }) as HTMLInputElement;
  const code = h('input', { class: 'st-lcdin wide', placeholder: 'VW1.…' }) as HTMLInputElement;
  const apply = (s: Settings) => { S = sanitize(s); rebuildControls(); commit(); toast(T('loaded')); };
  return module('★', T('presets'), 'm-presets st-wide',
    userPresets.length ? h('div', { class: 'st-chips' }, ...userPresets.map((p, i) => h('span', { class: 'st-up' },
      on(h('button', { type: 'button', class: 'st-chip' }, `★ ${p.name}`), 'click', () => apply(p.s)),
      on(h('button', { type: 'button', class: 'st-x', 'aria-label': `${T('clear')} ${p.name}` }, icon('close', 14)), 'click', () => { userPresets.splice(i, 1); store.set(K('presets.v1'), JSON.stringify(userPresets)); rebuildControls(); })))) : null,
    h('div', { class: 'st-row' }, name, btn(T('save'), () => {
      const n = name.value.trim(); if (!n) { name.focus(); return; }
      userPresets = [...userPresets.filter((p) => p.name !== n), { name: n, s: structuredClone(S) }];
      store.set(K('presets.v1'), JSON.stringify(userPresets)); rebuildControls();
    }, 'st-key sm')),
    h('div', { class: 'st-row' },
      btn([icon('download', 16), T('exportJ')], () => download(new Blob([JSON.stringify({ app: 'vynoriq-voice', settings: S }, null, 2)], { type: 'application/json' }), 'voice-settings.json'), 'st-key sm'),
      btn([icon('upload', 16), T('importJ')], () => void pickFiles('.json,application/json', false).then(async (f) => {
        if (!f[0]) return;
        try { const j = JSON.parse(await f[0].text()); apply(j.settings ?? j); } catch { toast(T('badCode'), 'bad'); }
      }), 'st-key sm'),
      btn([icon('copy', 16), T('share')], () => { void navigator.clipboard?.writeText(toCode(S)).then(() => toast(T('copied')), () => { code.value = toCode(S); code.select(); }); }, 'st-key sm'),
      btn(T('remember'), () => { store.set(K('settings.v1'), JSON.stringify(S)); toast(T('saved')); }, 'st-key sm'),
      btn(T('defaults'), () => { store.del(K('settings.v1')); apply(structuredClone(DEFAULTS)); }, 'st-key sm danger')),
    h('div', { class: 'st-row' }, code, btn(T('paste'), () => { try { apply(fromCode(code.value)); } catch { toast(T('badCode'), 'bad'); } }, 'st-key sm')),
  );
}

/* ---------------- console (player) ---------------- */
const progHost = h('div', { class: 'st-prog', hidden: true }, h('div', { class: 'st-prog-t' }, h('span', {})), h('small', {}));
function setProgress(label: string | null, p = 0) {
  progress = label ? { label, p } : null;
  progHost.hidden = !progress;
  if (progress) {
    (progHost.querySelector('span') as HTMLElement).style.width = `${Math.round(Math.max(0.02, progress.p) * 100)}%`;
    progHost.querySelector('small')!.textContent = `${progress.label} ${Math.round(progress.p * 100)}%`;
  }
}
const statsHost = h('div', { class: 'st-lcd stats' });
function paintStats() {
  const cell = (l: string, v: string, bad = false) => h('span', {}, h('small', {}, l), h('b', { class: bad ? 'bad' : '' }, v));
  if (!stats) { statsHost.replaceChildren(cell('LUFS', '--.-'), cell('PEAK', '--.-'), cell(T('length'), '-:--')); return; }
  statsHost.replaceChildren(cell('LUFS', stats.lufs.toFixed(1)), cell('PEAK dBTP', stats.peakDb.toFixed(1), stats.peakDb > -0.05),
    cell(T('length'), fmtTime(stats.seconds, false)), cell('CLICKS', String(stats.clicks.length)));
}
const undoBtn = btn(icon('undo', 18), undo, 'st-key icon', { 'aria-label': T('undo'), title: `${T('undo')} (Ctrl+Z)` });
const redoBtn = btn(icon('redo', 18), redo, 'st-key icon', { 'aria-label': T('redo'), title: `${T('redo')} (Ctrl+Shift+Z)` });
function paintUndo() { undoBtn.disabled = hIndex <= 0; redoBtn.disabled = hIndex >= history.length - 1; }
const timeEl = h('span', { class: 'st-time' }, '0:00.0');

function consoleUI(): HTMLElement {
  if (!file) return h('div');
  const playing = player.playing;
  const canManual = !S.shorten;
  return h('section', { class: 'st-console' },
    h('div', { class: 'st-cbar' },
      h('span', { class: 'st-power', 'aria-hidden': 'true' }),
      h('span', { class: 'st-engrave' }, `${APP_NAME.toUpperCase()} · V-1`),
      h('div', { class: 'st-lcd file' }, icon(file.isVideo ? 'video' : 'file', 15), h('b', {}, file.name), h('small', {}, fmtTime(file.seconds, false))),
      h('div', { class: 'st-row' },
        selector([['wave', T('wave')], ['spec', T('spec')]], view.mode, (v) => { view.mode = v; build(); }, 'mini'),
        btn(icon('zout', 17), () => view.zoomBy(0.5), 'st-key icon sm', { 'aria-label': 'Zoom out' }),
        btn(icon('zin', 17), () => view.zoomBy(2), 'st-key icon sm', { 'aria-label': 'Zoom in' }),
        btn(T('fit'), () => view.fit(), 'st-key sm'),
        btn([icon('upload', 16), T('newFile')], () => void pickFiles(ACCEPT, true).then(openFiles), 'st-key sm'))),
    h('div', { class: 'st-deck' },
      h('div', { class: `st-screen${manual ? ' manual' : ''}${player.showBefore ? ' before' : ''}` },
        view.canvas, h('span', { class: 'st-badge' }, player.showBefore ? T('before') : T('after')), timeEl, h('span', { class: 'st-glass', 'aria-hidden': 'true' })),
      h('div', { class: 'st-side' }, h('div', { class: 'st-orbwin' }, orb.canvas), h('div', { class: 'st-vus' }, h('div', { class: 'st-vu' }, vuIn.canvas), h('div', { class: 'st-vu' }, vuOut.canvas)))),
    view.bar,
    progHost,
    h('div', { class: 'st-transport' },
      btn([icon(playing ? 'pause' : 'play', 22), h('span', {}, playing ? T('pause') : T('play'))], async () => { if (player.playing) player.pause(); else if (!out) { toast(t('notReady')); return; } else await player.play(); build(); }, `st-go play${playing ? ' on' : ''}`),
      btn(icon('stop', 18), () => { player.stop(); build(); }, 'st-key icon', { 'aria-label': T('stop') }),
      btn(icon('loop', 18), () => { player.setLoop(!player.loop); build(); }, `st-key icon${player.loop ? ' on' : ''}`, { 'aria-pressed': String(player.loop), 'aria-label': T('loop') }),
      on(h('button', { type: 'button', class: `st-ab${player.showBefore ? ' before' : ''}`, 'aria-pressed': String(player.showBefore), title: T('ab') },
        h('span', { class: 'a' }, T('after')), h('span', { class: 'b' }, T('before'))), 'click', () => abToggle()),
      undoBtn, redoBtn,
      btn([icon('eraser', 17), manual ? T('manualDone') : T('manual')], () => { manual = !manual; build(); }, `st-key sm${manual ? ' on green' : ''}`, { disabled: !canManual, title: canManual ? T('manualHint') : T('manualOff') }),
      statsHost),
    manual ? h('p', { class: 'st-note' }, T('manualHint')) : null,
  );
}
function abToggle() { player.setBeforeOn(!player.showBefore); view.showBefore = player.showBefore; build(); }

/* ---------------- start screen ---------------- */
// No separate landing page. Same layout as every other tool on vynoriq.com/tools:
// a short title and one line, then straight into the tool (drop a file or record).
function startUI(): HTMLElement {
  const pick = () => void pickFiles(ACCEPT, true).then(openFiles);
  const drop = h('div', { class: 'st-drop', tabindex: 0, role: 'button', 'aria-label': T('drop') },
    h('span', { class: 'st-drop-ico' }, icon('upload', 28)), h('b', {}, T('drop')), h('span', {}, T('dropHint')));
  on(drop, 'click', pick);
  on(drop, 'keydown', (e) => { const k = (e as KeyboardEvent).key; if (k === 'Enter' || k === ' ') { e.preventDefault(); pick(); } });
  return h('section', { class: 'st-start' },
    h('div', { class: 'k-hero' }, h('div', { class: 'k-hero-t' },
      h('span', { class: 'k-kick' }, T('kick')),
      h('h1', {}, T('h1')),
      h('p', { class: 'k-lead' }, T('lead')))),
    drop,
    h('div', { class: 'st-cta' },
      btn([icon('upload', 20), T('open')], pick, 'st-go'),
      btn([icon('mic', 20), rec ? T('stopRec') : T('record')], () => void toggleRecord(), `st-key${rec ? ' rec' : ''}`),
      rec ? h('span', { class: 'st-rectime' }, '0:00') : null),
    progHost);
}

/* ---------------- batch ---------------- */
function batchUI(): HTMLElement {
  const rows = batch.map((b, i) => h('div', { class: `st-brow ${b.state}` },
    h('span', { class: 'st-bico' }, icon(isVideoFile(b.file) ? 'video' : 'file', 16)),
    h('b', {}, b.file.name),
    h('span', { class: 'st-bstate' }, T(b.state === 'done' ? 'doneW' : b.state === 'fail' ? 'failed' : b.state === 'work' ? 'working' : 'waiting')),
    h('small', {}, b.note ?? ''),
    b.state === 'work' ? h('span') : on(h('button', { type: 'button', class: 'st-x', 'aria-label': T('clear') }, icon('close', 14)), 'click', () => { batch.splice(i, 1); paintBatch(); })));
  return module('⧉', T('batch'), 'st-batch st-wide',
    hint('batchHint'),
    batch.length ? h('div', { class: 'st-blist' }, ...rows) : null,
    h('div', { class: 'st-row' },
      btn([icon('plus', 16), T('addFiles')], () => void pickFiles(ACCEPT, true).then((f) => { for (const x of f) batch.push({ file: x, state: 'wait' }); paintBatch(); }), 'st-key sm'),
      batch.length ? btn([icon('download', 16), T('runAll')], () => void runBatch(), 'st-go sm', { disabled: busy }) : null,
      batch.length ? btn(T('clear'), () => { batch.splice(0, batch.length, ...batch.filter((b) => b.state === 'work')); paintBatch(); }, 'st-key sm') : null));
}
function paintBatch() { const old = document.querySelector('.st-batch'); if (old) old.replaceWith(batchUI()); }

/* ---------------- page ---------------- */
const app = document.getElementById('app')!;
// One page element for the app's whole life: build() swaps what is inside it. Replacing the element
// itself replayed the site's page-in fade on every Play / Stop / A-B click (the whole screen blinked).
const page = h('div', { class: 'k-page st-page' });
// Same for <main>: the site stylesheet (ayra-glass.css) fades in every `main` element, so a new one on
// each Play / Pause / Loop / A-B press made the whole screen blink. Keep one and swap its contents.
const mainEl = h('main', { class: 'k-main' });
function build() {
  const lang = getLang();
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === 'ur' ? 'rtl' : 'ltr';
  document.body.classList.toggle('ur', lang === 'ur');
  // the same tool bar as every other tool (suite kit shell): back link, notch icon, name; the site menu
  // bar and footer go around the page from assemble.py
  const top = h('header', { class: 'k-top' },
    h('div', { class: 'k-top-l' },
      h('a', { class: 'k-back', href: '../', 'aria-label': 'Back to all tools' }, icon('back', 18), h('span', { class: 'k-back-t' }, lang === 'ur' ? 'تمام ٹولز' : 'All tools')),
      h('a', { class: 'k-brand', href: './' }, h('span', { class: 'k-icow' }, h('img', { src: './icon.webp?v=3', width: 40, height: 40, alt: '', class: 'k-ico' })),
        h('span', {}, h('b', {}, APP_NAME), h('small', {}, T('tagline'))))),
    h('div', { class: 'st-row st-navr' },
      h('span', { class: 'k-safe' }, icon('lock', 15), T('safe')),
      selector<'simple' | 'pro'>([['simple', T('simple')], ['pro', T('pro')]], mode, (v) => { mode = v; store.set(K('mode'), v); build(); }, 'mini'),
      selector<Lang>([['en', 'EN'], ['ur', 'اردو']], lang, (v) => { setLang(v); store.set(K('lang'), v); build(); }, 'mini')));
  rebuildControls();
  mainEl.replaceChildren(...[file ? null : startUI(), consoleUI(), file ? rackHost : null, batchUI(),
    h('footer', { class: 'st-foot' }, h('span', {}, icon('lock', 15), T('privacy')), h('span', {}, T('shortcuts')),
      h('span', {}, 'Open source inside: RNNoise · DeepFilterNet · Mediabunny · fflate'))].filter((x): x is HTMLElement => !!x));
  // swap only the header: taking <main> out and back in would restart its fade as well
  if (mainEl.parentNode === page && page.firstElementChild !== mainEl) page.firstElementChild!.replaceWith(top);
  else page.replaceChildren(top, mainEl);
  if (page.parentNode !== app) app.replaceChildren(page, toastHost());
  paintStats(); paintUndo(); setProgress(progress?.label ?? null, progress?.p ?? 0);
  requestAnimationFrame(() => view.draw());
}

/* ---------------- animation loop ---------------- */
let lastT = performance.now();
function tick(now: number) {
  const dt = Math.min(64, now - lastT); lastT = now;
  if (file) {
    const tm = player.time;
    timeEl.textContent = `${fmtTime(tm)} / ${fmtTime(player.duration)}`;
    if (player.playing) { view.follow(tm); view.draw(); }
    vuIn.update(player.meter('in') + 20 * Math.log10(player.beforeGain || 1));
    vuOut.update(player.meter('out'));
  }
  let lvl = player.playing ? player.meter(player.showBefore ? 'in' : 'out') : -60;
  if (rec) {
    const d = new Float32Array(rec.an.fftSize); rec.an.getFloatTimeDomainData(d);
    let m = 0; for (const v of d) m = Math.max(m, Math.abs(v));
    lvl = 20 * Math.log10(m + 1e-9);
    const el = document.querySelector('.st-rectime'); if (el) el.textContent = fmtTime((performance.now() - rec.t0) / 1000, false);
  }
  orb.feed(lvl, player.spectrum());
  if (orb.canvas.isConnected) orb.draw(dt);
  requestAnimationFrame(tick);
}
player.onEnd = () => build();

/* ---------------- keys, drag & drop ---------------- */
on(window, 'keydown', (e) => {
  const k = e as KeyboardEvent;
  const tag = (k.target as HTMLElement)?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (k.target as HTMLElement)?.getAttribute?.('role') === 'slider') return;
  if (!file) return;
  if (k.code === 'Space') { k.preventDefault(); if (player.playing) player.pause(); else if (!out) { toast(t('notReady')); return; } else void player.play(); build(); }
  else if (k.key === 'b' || k.key === 'B') abToggle();
  else if ((k.ctrlKey || k.metaKey) && k.key.toLowerCase() === 'z') { k.preventDefault(); if (k.shiftKey) redo(); else undo(); }
  else if ((k.ctrlKey || k.metaKey) && k.key.toLowerCase() === 'y') { k.preventDefault(); redo(); }
  else if (k.key === 'Escape' && manual) { manual = false; build(); }
  else if (k.key === '+' || k.key === '=') view.zoomBy(2);
  else if (k.key === '-') view.zoomBy(0.5);
  else if (k.key === '0') view.fit();
});
on(window, 'dragover', (e) => { e.preventDefault(); document.body.classList.add('dragging'); });
on(window, 'dragleave', (e) => { if (!(e as DragEvent).relatedTarget) document.body.classList.remove('dragging'); });
on(window, 'drop', (e) => {
  e.preventDefault(); document.body.classList.remove('dragging');
  const f = [...((e as DragEvent).dataTransfer?.files ?? [])];
  if (f.length) void openFiles(f);
});
on(window, 'resize', () => paintEq());

build();
requestAnimationFrame(tick);

