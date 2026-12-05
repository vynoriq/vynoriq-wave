// Builds a noisy test file from a clean voice WAV: fan noise, 50 Hz hum, clicks, a little room echo, and a long pause.
import { readFileSync, writeFileSync } from 'node:fs';
const [, , inp, outp] = process.argv;
const b = readFileSync(inp);
let o = 12, fmt, data;
while (o < b.length) { const id = b.toString('ascii', o, o + 4), sz = b.readUInt32LE(o + 4); if (id === 'fmt ') fmt = o + 8; if (id === 'data') { data = [o + 8, sz]; break; } o += 8 + sz; }
const sr = b.readUInt32LE(fmt + 4), n = data[1] / 2;
const x = new Float32Array(n); for (let i = 0; i < n; i++) x[i] = b.readInt16LE(data[0] + i * 2) / 32768;
// insert 2.5 s pause in the middle
const mid = Math.floor(n * 0.45), pause = sr * 2.5;
const y = new Float32Array(n + pause); y.set(x.subarray(0, mid)); y.set(x.subarray(mid), mid + pause);
let seed = 7; const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1;
// room echo (two reflections + tail)
const z = new Float32Array(y.length);
for (let i = 0; i < y.length; i++) { z[i] = y[i] * 0.8 + (i > 2400 ? y[i - 2400] * 0.25 : 0) + (i > 6200 ? y[i - 6200] * 0.15 : 0) + (i > 11000 ? z[i - 11000] * 0.12 : 0); }
// pink-ish fan noise + hum + clicks
let p1 = 0, p2 = 0;
for (let i = 0; i < z.length; i++) {
  const w = rnd(); p1 = 0.97 * p1 + 0.03 * w; p2 = 0.6 * p2 + 0.4 * w;
  z[i] += p1 * 0.09 + p2 * 0.012 + 0.012 * Math.sin(2 * Math.PI * 50 * i / sr) + 0.006 * Math.sin(2 * Math.PI * 150 * i / sr);
}
for (let k = 0; k < 14; k++) { const at = Math.floor((k + 0.5) / 14 * z.length); for (let j = 0; j < 30; j++) z[at + j] += (rnd() > 0 ? 1 : -1) * 0.35 * Math.exp(-j / 6); }
const out = Buffer.alloc(44 + z.length * 2);
out.write('RIFF', 0); out.writeUInt32LE(36 + z.length * 2, 4); out.write('WAVEfmt ', 8); out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22);
out.writeUInt32LE(sr, 24); out.writeUInt32LE(sr * 2, 28); out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34); out.write('data', 36); out.writeUInt32LE(z.length * 2, 40);
for (let i = 0; i < z.length; i++) out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(z[i] * 32767 * 0.8))), 44 + i * 2);
writeFileSync(outp, out);
console.log('wrote', outp, (z.length / sr).toFixed(1), 's');
