/* Every choice the user can make, the voice presets, and turning them into filters. */
import type { Band } from './dsp';

export type Engine = 'fast' | 'pro';
export type Format = 'wav16' | 'wav24' | 'mp3' | 'm4a';

export interface Settings {
  v: 1;
  // 1 · clean
  engine: Engine;
  noise: boolean; strength: number;          // 0..1 how much of the cleaned signal
  hum: 0 | 50 | 60;
  clicks: boolean; clickSens: number; clickSize: 'small' | 'large';
  echo: number;                              // 0..1
  // 2 · voice
  eqOn: boolean; preset: string; lowCut: boolean;
  warmth: number; clarity: number; air: number; // dB
  bands: number[];                           // 10-band EQ, dB
  saturation: boolean; drive: number;        // 0..1
  deEss: boolean; deEssAmt: number;          // 0..1
  // 3 · dynamics
  leveler: boolean; breath: number;          // dB to lower breaths and gaps (0 = off)
  shorten: boolean; maxPause: number; keepPause: number; // seconds
  // 4 · output
  target: number; ceiling: number;           // LUFS, dBTP
  trimStart: number; trimEnd: number;        // seconds cut from each end
  fadeIn: number; fadeOut: number;           // seconds
  mono: boolean;
  format: Format; mp3Kbps: number;
}

export const BAND_FREQS = [31, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];

export const DEFAULTS: Settings = {
  v: 1,
  engine: 'pro', noise: true, strength: 0.85, hum: 50, clicks: true, clickSens: 0.5, clickSize: 'large', echo: 0,
  eqOn: true, preset: 'natural', lowCut: true, warmth: 0, clarity: 0, air: 0, bands: BAND_FREQS.map(() => 0),
  saturation: false, drive: 0.3, deEss: true, deEssAmt: 0.5,
  leveler: true, breath: 6, shorten: false, maxPause: 1.0, keepPause: 0.5,
  target: -14, ceiling: -1, trimStart: 0, trimEnd: 0, fadeIn: 0, fadeOut: 0, mono: false,
  format: 'mp3', mp3Kbps: 192,
};

export interface Preset { id: string; en: string; ur: string; hint_en: string; hint_ur: string; bands: Band[] }

/** Our own voice tones. Low cut is separate (a switch), so presets only shape the tone. */
export const PRESETS: Preset[] = [
  { id: 'flat', en: 'Flat', ur: 'بغیر تبدیلی', hint_en: 'No tone change at all.', hint_ur: 'آواز کا رنگ بالکل نہیں بدلتا۔', bands: [] },
  { id: 'natural', en: 'Natural', ur: 'قدرتی', hint_en: 'Your own voice, just tidier.', hint_ur: 'آپ کی اپنی آواز، بس صاف۔',
    bands: [{ type: 'peak', f: 320, g: -1.5, q: 1 }, { type: 'peak', f: 3200, g: 1, q: 1 }] },
  { id: 'warm', en: 'Warm', ur: 'گرم', hint_en: 'For a thin or harsh voice.', hint_ur: 'پتلی یا چبھتی آواز کے لیے۔',
    bands: [{ type: 'lowshelf', f: 160, g: 2.5, q: 0.7 }, { type: 'peak', f: 3000, g: -1, q: 1 }, { type: 'highshelf', f: 8000, g: -1.5, q: 0.7 }] },
  { id: 'clear', en: 'Clear', ur: 'واضح', hint_en: 'For a muffled voice.', hint_ur: 'دبی ہوئی آواز کے لیے۔',
    bands: [{ type: 'peak', f: 260, g: -2.5, q: 1 }, { type: 'peak', f: 3500, g: 2.5, q: 0.9 }, { type: 'highshelf', f: 10000, g: 1.5, q: 0.7 }] },
  { id: 'broadcast', en: 'Broadcast', ur: 'ریڈیو', hint_en: 'Full, polished radio voice.', hint_ur: 'بھری ہوئی، چمکدار ریڈیو آواز۔',
    bands: [{ type: 'peak', f: 110, g: 3, q: 0.9 }, { type: 'peak', f: 420, g: -2, q: 1.1 }, { type: 'peak', f: 2600, g: 2, q: 1 }, { type: 'highshelf', f: 10000, g: 2, q: 0.7 }] },
  { id: 'podcast', en: 'Podcast', ur: 'پوڈکاسٹ', hint_en: 'Close, easy to listen to for long.', hint_ur: 'قریب اور دیر تک سننے میں آسان۔',
    bands: [{ type: 'peak', f: 100, g: 1.5, q: 0.9 }, { type: 'peak', f: 300, g: -2, q: 1 }, { type: 'peak', f: 2200, g: 1.5, q: 1 }, { type: 'peak', f: 6500, g: -0.8, q: 1.5 }] },
  { id: 'deep', en: 'Deep', ur: 'بھاری', hint_en: 'More weight and depth.', hint_ur: 'زیادہ وزن اور گہرائی۔',
    bands: [{ type: 'peak', f: 120, g: 4, q: 0.8 }, { type: 'peak', f: 250, g: 1, q: 1 }, { type: 'peak', f: 4200, g: -1, q: 1 }] },
  { id: 'bright', en: 'Bright', ur: 'چمکدار', hint_en: 'Crisp and present, for videos.', hint_ur: 'تیز اور سامنے، ویڈیو کے لیے۔',
    bands: [{ type: 'peak', f: 300, g: -1.5, q: 1 }, { type: 'peak', f: 4000, g: 3, q: 0.9 }, { type: 'highshelf', f: 12000, g: 3, q: 0.7 }] },
  { id: 'phonefix', en: 'Phone mic fix', ur: 'موبائل مائیک', hint_en: 'Fills out a thin phone recording.', hint_ur: 'موبائل کی پتلی ریکارڈنگ کو بھرتا ہے۔',
    bands: [{ type: 'peak', f: 150, g: 3, q: 0.8 }, { type: 'peak', f: 1200, g: -1, q: 1 }, { type: 'peak', f: 4500, g: -2, q: 1.2 }, { type: 'highshelf', f: 9000, g: -2, q: 0.7 }] },
  { id: 'boom', en: 'Remove boom', ur: 'گونج دار بیس کم', hint_en: 'Too much bass from a close mic.', hint_ur: 'قریب مائیک کا زیادہ بیس کم کرتا ہے۔',
    bands: [{ type: 'lowshelf', f: 220, g: -5, q: 0.7 }, { type: 'peak', f: 3000, g: 1, q: 1 }] },
  { id: 'phone', en: 'Phone call (effect)', ur: 'فون کال (اثر)', hint_en: 'An effect: sounds like a phone line.', hint_ur: 'اثر: فون لائن جیسی آواز۔',
    bands: [{ type: 'hp', f: 320, q: 0.9 }, { type: 'hp', f: 320, q: 0.9 }, { type: 'lp', f: 3400, q: 0.9 }, { type: 'lp', f: 3400, q: 0.9 }, { type: 'peak', f: 1500, g: 4, q: 1 }] },
];

/** All tone filters for these settings (preset + warmth/clarity/air + 10 bands + low cut). */
export function eqBands(s: Settings): Band[] {
  const out: Band[] = [];
  if (s.lowCut) out.push({ type: 'hp', f: 80, q: 0.707 }, { type: 'hp', f: 80, q: 0.707 });
  if (!s.eqOn) return out;
  const p = PRESETS.find((x) => x.id === s.preset);
  if (p) out.push(...p.bands);
  const bands = s.bands;
  if (s.warmth) out.push({ type: 'lowshelf', f: 200, g: s.warmth, q: 0.7 });
  if (s.clarity) out.push({ type: 'peak', f: 3000, g: s.clarity, q: 0.8 });
  if (s.air) out.push({ type: 'highshelf', f: 10000, g: s.air, q: 0.7 });
  bands.forEach((g, i) => { if (g) out.push({ type: 'peak', f: BAND_FREQS[i], g, q: 1.2 }); });
  return out;
}

/** Fills in anything missing from older or hand-edited preset files, and clamps the numbers. */
export function sanitize(x: unknown): Settings {
  const s = { ...DEFAULTS, ...(typeof x === 'object' && x ? (x as Partial<Settings>) : {}) } as Settings;
  const num = (v: unknown, lo: number, hi: number, d: number) => (typeof v === 'number' && isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
  const D = DEFAULTS;
  s.strength = num(s.strength, 0, 1, D.strength); s.clickSens = num(s.clickSens, 0, 1, D.clickSens); s.echo = num(s.echo, 0, 1, 0);
  s.warmth = num(s.warmth, -12, 12, 0); s.clarity = num(s.clarity, -12, 12, 0); s.air = num(s.air, -12, 12, 0);
  s.drive = num(s.drive, 0, 1, D.drive); s.deEssAmt = num(s.deEssAmt, 0, 1, D.deEssAmt); s.breath = num(s.breath, 0, 24, D.breath);
  s.maxPause = num(s.maxPause, 0.3, 5, D.maxPause); s.keepPause = num(s.keepPause, 0.1, 2, D.keepPause);
  s.target = num(s.target, -30, -6, D.target); s.ceiling = num(s.ceiling, -6, 0, D.ceiling);
  s.trimStart = num(s.trimStart, 0, 36000, 0); s.trimEnd = num(s.trimEnd, 0, 36000, 0); s.fadeIn = num(s.fadeIn, 0, 10, 0); s.fadeOut = num(s.fadeOut, 0, 10, 0);
  s.mp3Kbps = [96, 128, 160, 192, 256, 320].includes(s.mp3Kbps) ? s.mp3Kbps : D.mp3Kbps;
  s.bands = Array.isArray(s.bands) && s.bands.length === 10 ? s.bands.map((v) => num(v, -12, 12, 0)) : D.bands.slice();
  if (!['fast', 'pro'].includes(s.engine)) s.engine = D.engine;
  if (![0, 50, 60].includes(s.hum)) s.hum = D.hum;
  if (!['small', 'large'].includes(s.clickSize)) s.clickSize = D.clickSize;
  if (!['wav16', 'wav24', 'mp3', 'm4a'].includes(s.format)) s.format = D.format;
  if (typeof s.preset !== 'string') s.preset = D.preset;
  for (const k of ['noise', 'clicks', 'eqOn', 'lowCut', 'saturation', 'deEss', 'leveler', 'shorten', 'mono'] as const) s[k] = Boolean(s[k]);
  s.v = 1;
  return s;
}

/** Short share code for a set of settings (base64url of JSON). */
export function toCode(s: Settings): string {
  const json = JSON.stringify(s);
  const b = btoa(String.fromCharCode(...new TextEncoder().encode(json)));
  return 'VW1.' + b.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function fromCode(code: string): Settings {
  const c = code.trim().replace(/^VW1\./, '').replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(c + '==='.slice((c.length + 3) % 4));
  const json = new TextDecoder().decode(Uint8Array.from(bin, (ch) => ch.charCodeAt(0)));
  return sanitize(JSON.parse(json));
}
