import { describe, expect, it } from 'vitest';
import * as D from '../src/engine/dsp';
import { DEFAULTS, fromCode, sanitize, toCode } from '../src/engine/settings';

const sine = (f: number, amp: number, sec: number) => Float32Array.from({ length: D.SR * sec }, (_, i) => amp * Math.sin((2 * Math.PI * f * i) / D.SR));

describe('loudness', () => {
  it('measures a full-scale 997 Hz sine at about -3 LUFS', () => {
    expect(D.lufs([sine(997, 1, 5)])).toBeCloseTo(-3.01, 1);
  });
  it('normalizes to the target and keeps the true peak under the ceiling', () => {
    const x = sine(440, 0.05, 6);
    for (let i = 0; i < x.length; i += 4800) x[i] = 0.9; // spikes
    const ch = [x];
    const l = D.normalize(ch, -14, -1);
    expect(Math.abs(l + 14)).toBeLessThan(0.6);
    expect(D.gainToDb(D.truePeak(ch))).toBeLessThanOrEqual(-0.9);
  });
});

describe('filters', () => {
  it('hum notch removes 50 Hz but keeps 1 kHz', () => {
    const hum = sine(50, 0.5, 2), tone = sine(1000, 0.5, 2);
    D.removeHum(hum, 50); D.removeHum(tone, 50);
    const rms = (x: Float32Array) => Math.sqrt(x.subarray(D.SR).reduce((s, v) => s + v * v, 0) / D.SR);
    expect(rms(hum)).toBeLessThan(0.02);
    expect(rms(tone)).toBeGreaterThan(0.33);
  });
  it('response of a +6 dB peak is +6 dB at its centre', () => {
    expect(D.responseDb([{ type: 'peak', f: 1000, g: 6, q: 1 }], 1000)).toBeCloseTo(6, 1);
  });
  it('fft round trip', () => {
    const re = Float64Array.from({ length: 64 }, (_, i) => Math.sin(i)), im = new Float64Array(64), r0 = re.slice();
    D.fft(re, im); D.fft(re, im, true);
    re.forEach((v, i) => expect(v).toBeCloseTo(r0[i], 9));
  });
});

describe('editing', () => {
  it('shortens a long pause', () => {
    const a = sine(300, 0.3, 1), z = new Float32Array(D.SR * 3), b = sine(300, 0.3, 1);
    const x = new Float32Array(a.length + z.length + b.length); x.set(a); x.set(z, a.length); x.set(b, a.length + z.length);
    const [y] = D.shortenSilence([x], 1, 0.5);
    expect(y.length / D.SR).toBeGreaterThan(2.3);
    expect(y.length / D.SR).toBeLessThan(2.8);
  });
  it('finds clicks in a quiet tone', () => {
    const x = sine(200, 0.1, 2);
    for (const at of [20000, 50000, 80000]) for (let j = 0; j < 20; j++) x[at + j] += 0.5 * Math.exp(-j / 4) * (j % 2 ? -1 : 1);
    const found = D.removeClicks([x], 0.5, 'large');
    expect(found.length).toBe(3);
  });
  it('finds the lag of a delayed copy', () => {
    const x = Float32Array.from({ length: D.SR * 5 }, (_, i) => Math.sin(i * 0.05) * Math.sin(i * 0.0007) + Math.sin(i * 0.31) * 0.3);
    const y = new Float32Array(x.length); y.set(x.subarray(0, x.length - 480), 480);
    expect(D.findLag(x, y)).toBe(480);
  });
});

describe('settings', () => {
  it('share code round trip', () => {
    const s = { ...DEFAULTS, preset: 'warm', target: -16, bands: DEFAULTS.bands.map((_, i) => i - 3) };
    expect(fromCode(toCode(s))).toEqual(sanitize(s));
  });
  it('sanitize clamps bad values', () => {
    const s = sanitize({ strength: 9, target: -99, format: 'exe', bands: [1] });
    expect(s.strength).toBe(1); expect(s.target).toBe(-30); expect(s.format).toBe(DEFAULTS.format); expect(s.bands.length).toBe(10);
  });
});
