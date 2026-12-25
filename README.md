# Vynoriq Wave

> 🌐 **More free tools and Windows software at [vynoriq.com](https://vynoriq.com)**: [Free tools](https://vynoriq.com/tools/) · [Toolbox](https://vynoriq.com/tools/all/) · [Software](https://vynoriq.com/software/)

## In short

- **What it does:** Cleans the voice in your audio and video files: removes noise, hum, clicks and echo, fixes voice tone and sets the right loudness.
- **Why use it:** Studio-clean voice for podcasts, reels and lessons, right in your browser. Nothing is uploaded and no sign-up is needed.
- **Price:** Free. More free tools and software at [vynoriq.com](https://vynoriq.com).


**Free voice cleaner for audio and video that runs fully in your browser.** Drop in a recording or a video and get back clean, studio-like speech. Nothing is uploaded, there is no account, and there are no limits.

**Use it online:** [vynoriq.com/tools/wave](https://vynoriq.com/tools/wave/)

![Vynoriq Wave console](docs/console.png)

![Vynoriq Wave start screen](docs/start.png)

## What it does

- **AI noise removal** with two engines:
  - *AI Pro* (DeepFilterNet 3) is the strongest and keeps the voice natural. It downloads an 18 MB model once.
  - *Fast* (RNNoise) is light and quick. While the AI Pro model downloads, you already hear the Fast result.
- **Strength knob** mixes the clean and original sound, so changes are instant and the model does not re-run.
- **Hum remover** for 50 Hz or 60 Hz mains hum plus 6 harmonics.
- **Mouth click remover**, with the clicks marked on the waveform.
- **Room echo reduction** to cut late reverb.
- **Voice tone presets**, 11 in all: Natural, Warm, Clear, Broadcast, Podcast, Deep, Bright, Phone fix and more. Each has warmth, clarity and air knobs plus a 10-band EQ.
- **De-esser** and soft **saturation**.
- **Leveler** and **breath/gap control**.
- **Shorten long pauses**.
- **Manual clean**: drag across a cough or tap in a gap and it is replaced with your room's quiet tone.
- **Loudness targets** in LUFS (TikTok, YouTube, Podcast, TV, Mono or custom) with a true-peak limiter.
- **Before/After** switch, loudness-matched, so you hear the real difference.
- **Trim, fades and mono**.
- **Output formats**:
  - Audio: MP3, M4A (AAC), WAV 16-bit or WAV 24-bit.
  - Video: comes back as a video with the cleaned sound. The picture is copied, not re-encoded.
- **Batch**: drop several files and get a ZIP back, all with the same settings.
- **Undo/redo** and **share codes** for your settings.
- **Record from the mic** directly.
- **English and Urdu (RTL)** interface.
- **Simple and Pro** modes.

## The console

A 3D studio console with:
- rotary knobs (drag, mouse wheel, arrow keys; double-click resets);
- analog IN/OUT VU meters;
- a live holographic sound orb;
- a waveform and spectrum view with zoom.

**Keyboard:** `Space` plays, `B` switches before/after, `Ctrl+Z` undoes, `Esc` leaves manual clean.

## Run it

```bash
npm install
npm run dev      # local dev server
npm run build    # static site in dist/
npm test         # DSP unit tests
```

The build is a plain static site, so any web host works. Only the AI Pro model (about 18 MB) is fetched on first use, from the same site.

## How it works

1. **Decoding.** Everything is decoded to 48 kHz. Audio files go through Web Audio; video files and other formats go through [Mediabunny](https://mediabunny.dev).
2. **Processing.** A Web Worker runs the pipeline in this order:
   1. noise model
   2. hum notch
   3. room-tone fill
   4. click repair
   5. echo reduction
   6. EQ
   7. de-esser
   8. saturation
   9. leveler
   10. trim and pause shortening
   11. BS.1770 loudness normalize with a 4× oversampled true-peak limiter
   12. fades
3. **Video.** Video is re-muxed with the cleaned audio track (AAC).

## Credits

These open-source projects are used:

| Project | Use | License |
| --- | --- | --- |
| [RNNoise](https://github.com/xiph/rnnoise) via [@shiguredo/rnnoise-wasm](https://github.com/shiguredo/rnnoise-wasm) | Fast engine | BSD-3-Clause / Apache-2.0 |
| [DeepFilterNet](https://github.com/Rikorose/DeepFilterNet) via denoise-voice-clarity | AI Pro engine (vendored in `src/vendor/dfn`) | MIT / Apache-2.0 |
| [Mediabunny](https://github.com/Vanilagy/mediabunny) | Decoding and encoding audio and video | MPL-2.0 |
| [fflate](https://github.com/101arrowz/fflate) | Batch ZIP | MIT |
| [Noto Nastaliq Urdu](https://fonts.google.com/noto/specimen/Noto+Nastaliq+Urdu) | Urdu font | OFL-1.1 |

## License

MIT © Vynoriq. See [LICENSE](LICENSE). Third-party parts keep their own licenses (see above and `src/vendor/dfn/LICENSE`).

More free tools: [vynoriq.com/tools](https://vynoriq.com/tools/)

## More from Vynoriq

🌐 **Visit [vynoriq.com](https://vynoriq.com)** for more free tools and software, all free to start and with no sign-up:

- **[Free browser tools](https://vynoriq.com/tools/)**: PDF, images, video, Urdu, construction calculators. Everything runs in your browser and nothing is uploaded.
- **[Toolbox](https://vynoriq.com/tools/all/)**: hundreds of small tools in one place.
- **[Windows software](https://vynoriq.com/software/)**: Planner Pro, Commercial, DocControl, ShowMe, Dub, Enhance and more.
