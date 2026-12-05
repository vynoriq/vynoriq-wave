/* Opening audio/video files and saving the result (WAV, MP3, M4A, or the video with the new sound). */
import {
  ALL_FORMATS, AudioBufferSink, AudioBufferSource, AudioSample, BlobSource, BufferTarget, Conversion, Input,
  Mp3OutputFormat, Mp4OutputFormat, Output, canEncodeAudio,
} from 'mediabunny';
import { SR } from './engine/dsp';
import type { Format } from './engine/settings';

export interface Loaded { name: string; base: string; isVideo: boolean; file: File; channels: Float32Array[]; seconds: number; srcRate: number }

const VIDEO_RE = /\.(mp4|mov|m4v|webm|mkv)$/i;
export const isVideoFile = (f: File) => f.type.startsWith('video/') || VIDEO_RE.test(f.name);
export const ACCEPT = 'audio/*,video/*,.wav,.mp3,.m4a,.aac,.ogg,.opus,.flac,.mp4,.mov,.m4v,.webm,.mkv';
const MAX_MB = 1024;

/** Resample any AudioBuffer to 48 kHz (keeps up to 2 channels). */
async function to48k(buf: AudioBuffer): Promise<Float32Array[]> {
  const chs = Math.min(2, buf.numberOfChannels);
  if (buf.sampleRate === SR && buf.numberOfChannels <= 2) return Array.from({ length: chs }, (_, c) => new Float32Array(buf.getChannelData(c)));
  const ctx = new OfflineAudioContext(chs, Math.max(1, Math.ceil(buf.duration * SR)), SR);
  const s = ctx.createBufferSource();
  s.buffer = buf; s.connect(ctx.destination); s.start();
  const r = await ctx.startRendering();
  return Array.from({ length: chs }, (_, c) => r.getChannelData(c).slice());
}

async function viaMediabunny(file: File, onP: (p: number) => void): Promise<{ channels: Float32Array[]; rate: number }> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  const track = await input.getPrimaryAudioTrack();
  if (!track) throw new Error('noaudio');
  const dur = (await input.computeDuration()) || 1;
  const rate = track.sampleRate, chs = Math.min(2, track.numberOfChannels);
  const parts: Float32Array[][] = Array.from({ length: chs }, () => []);
  let frames = 0;
  const sink = new AudioBufferSink(track);
  const t0 = await track.getFirstTimestamp();
  for await (const { buffer, timestamp } of sink.buffers()) {
    // put each piece where its timestamp says (keeps sync with the video)
    const want = Math.round((timestamp - t0) * rate);
    if (want > frames) { for (let c = 0; c < chs; c++) parts[c].push(new Float32Array(want - frames)); frames = want; }
    for (let c = 0; c < chs; c++) parts[c].push(buffer.getChannelData(Math.min(c, buffer.numberOfChannels - 1)).slice());
    frames += buffer.length;
    onP(Math.min(0.99, timestamp / dur));
  }
  input.dispose?.();
  const join = (p: Float32Array[]) => { const o = new Float32Array(frames); let w = 0; for (const a of p) { o.set(a.subarray(0, Math.max(0, Math.min(a.length, frames - w))), w); w += a.length; } return o; };
  const merged = parts.map(join);
  if (rate === SR) return { channels: merged, rate };
  const ab = new AudioBuffer({ length: Math.max(1, frames), numberOfChannels: chs, sampleRate: rate });
  merged.forEach((d, c) => ab.copyToChannel(d as Float32Array<ArrayBuffer>, c));
  return { channels: await to48k(ab), rate };
}

export async function decodeFile(file: File, onP: (p: number) => void = () => {}): Promise<Loaded> {
  if (file.size > MAX_MB * 1024 * 1024) throw new Error('toobig');
  const isVideo = isVideoFile(file);
  const base = file.name.replace(/\.[^.]+$/, '') || 'audio';
  let channels: Float32Array[] | null = null;
  let srcRate = SR;
  if (!isVideo) {
    try {
      const ac = new OfflineAudioContext(1, 1, SR);
      const buf = await ac.decodeAudioData(await file.arrayBuffer());
      srcRate = buf.sampleRate; // decodeAudioData already resamples to the context rate
      channels = await to48k(buf);
    } catch { channels = null; }
  }
  if (!channels) {
    try { const r = await viaMediabunny(file, onP); channels = r.channels; srcRate = r.rate; }
    catch (e) { throw new Error(e instanceof Error && e.message === 'noaudio' ? 'noaudio' : 'unreadable'); }
  }
  if (!channels.length || channels[0].length < SR * 0.2) throw new Error('tooshort');
  return { name: file.name, base, isVideo, file, channels, seconds: channels[0].length / SR, srcRate };
}

/* ---------------- saving ---------------- */
export function wav(ch: Float32Array[], bits: 16 | 24): Blob {
  const n = ch[0].length, nc = ch.length, bps = bits / 8;
  const data = n * nc * bps;
  const buf = new ArrayBuffer(44 + data), v = new DataView(buf);
  const w = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + data, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true);
  v.setUint16(22, nc, true); v.setUint32(24, SR, true); v.setUint32(28, SR * nc * bps, true); v.setUint16(32, nc * bps, true); v.setUint16(34, bits, true);
  w(36, 'data'); v.setUint32(40, data, true);
  let o = 44;
  for (let i = 0; i < n; i++) for (let c = 0; c < nc; c++) {
    const s = Math.max(-1, Math.min(1, ch[c][i]));
    if (bits === 16) { v.setInt16(o, Math.round(s * 32767), true); o += 2; }
    else { const x = Math.round(s * 8388607); v.setUint8(o, x & 255); v.setUint8(o + 1, (x >> 8) & 255); v.setUint8(o + 2, (x >> 16) & 255); o += 3; }
  }
  return new Blob([buf], { type: 'audio/wav' });
}

let mp3Registered = false;
async function ensureMp3() {
  if (mp3Registered) return;
  if (!(await canEncodeAudio('mp3'))) { const { registerMp3Encoder } = await import('@mediabunny/mp3-encoder'); registerMp3Encoder(); }
  mp3Registered = true;
}

function toAudioBuffer(ch: Float32Array[]): AudioBuffer {
  const ab = new AudioBuffer({ length: ch[0].length, numberOfChannels: ch.length, sampleRate: SR });
  ch.forEach((d, c) => ab.copyToChannel(d as Float32Array<ArrayBuffer>, c));
  return ab;
}

async function encodeCompressed(ch: Float32Array[], codec: 'mp3' | 'aac', kbps: number): Promise<Blob> {
  if (codec === 'mp3') await ensureMp3();
  else if (!(await canEncodeAudio('aac', { numberOfChannels: ch.length, sampleRate: SR, bitrate: kbps * 1000 }))) throw new Error('noaac');
  const output = new Output({ format: codec === 'mp3' ? new Mp3OutputFormat() : new Mp4OutputFormat(), target: new BufferTarget() });
  const src = new AudioBufferSource({ codec, bitrate: kbps * 1000 });
  output.addAudioTrack(src);
  await output.start();
  // feed in 10 s pieces so very long files don't need one giant buffer
  const step = SR * 10;
  for (let i = 0; i < ch[0].length; i += step) await src.add(toAudioBuffer(ch.map((c) => c.subarray(i, Math.min(c.length, i + step)))));
  await output.finalize();
  return new Blob([output.target.buffer!], { type: codec === 'mp3' ? 'audio/mpeg' : 'audio/mp4' });
}

export async function encodeAudio(ch: Float32Array[], format: Format, kbps: number): Promise<{ blob: Blob; ext: string }> {
  if (format === 'wav16') return { blob: wav(ch, 16), ext: 'wav' };
  if (format === 'wav24') return { blob: wav(ch, 24), ext: 'wav' };
  if (format === 'mp3') return { blob: await encodeCompressed(ch, 'mp3', kbps), ext: 'mp3' };
  return { blob: await encodeCompressed(ch, 'aac', Math.min(kbps, 256)), ext: 'm4a' };
}

/** The original video with its sound replaced by the cleaned sound. The picture is copied, not re-encoded. */
export async function encodeVideo(file: File, ch: Float32Array[], kbps: number, onP: (p: number) => void): Promise<Blob> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  const at = await input.getPrimaryAudioTrack();
  if (!at) throw new Error('noaudio');
  const t0 = await at.getFirstTimestamp();
  const nc = ch.length;
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target: new BufferTarget() });
  const conv = await Conversion.init({
    input, output, tracks: 'primary',
    audio: {
      codec: 'aac', bitrate: Math.min(256, Math.max(128, kbps)) * 1000, forceTranscode: true,
      numberOfChannels: nc, sampleRate: SR,
      process: (sample) => {
        const n = sample.numberOfFrames;
        const start = Math.round((sample.timestamp - t0) * SR);
        const data = new Float32Array(n * nc);
        for (let c = 0; c < nc; c++) {
          const src = ch[c];
          for (let i = 0; i < n; i++) { const j = start + i; data[c * n + i] = j >= 0 && j < src.length ? src[j] : 0; }
        }
        const out = new AudioSample({ data, format: 'f32-planar', numberOfChannels: nc, sampleRate: SR, timestamp: sample.timestamp });
        sample.close();
        return out;
      },
    },
  });
  if (!conv.isValid) throw new Error('novideo');
  conv.onProgress = (p) => onP(p);
  await conv.execute();
  return new Blob([output.target.buffer!], { type: 'video/mp4' });
}

export async function aacSupported(): Promise<boolean> {
  try { return await canEncodeAudio('aac', { numberOfChannels: 2, sampleRate: SR, bitrate: 192000 }); } catch { return false; }
}
