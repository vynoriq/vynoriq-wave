/* A 3D rotary knob with a glowing value ring. Drag up/down (Shift = fine), mouse wheel, arrow keys, double-click resets. */
import { h } from '../kit/kit';

export interface KnobOpts {
  label: string; value: number; min: number; max: number; step: number;
  fmt: (v: number) => string; onChange: (v: number) => void; reset?: number; size?: 'lg' | 'md' | 'sm'; disabled?: boolean; bipolar?: boolean;
}

const NS = 'http://www.w3.org/2000/svg';
const SWEEP = 270, START = -135;
let gid = 0;
// While the page is being scrolled, a wheel tick that lands on a knob keeps scrolling the page
// instead of turning the knob (otherwise scrolling past the rack changed settings by accident).
let lastScroll = 0;
if (typeof window !== 'undefined') window.addEventListener('scroll', () => { lastScroll = performance.now(); }, { passive: true });

function arc(cx: number, cy: number, r: number, a0: number, a1: number): string {
  const p = (a: number) => [cx + r * Math.sin((a * Math.PI) / 180), cy - r * Math.cos((a * Math.PI) / 180)];
  const [x0, y0] = p(a0), [x1, y1] = p(a1);
  const large = Math.abs(a1 - a0) > 180 ? 1 : 0;
  return `M${x0.toFixed(2)} ${y0.toFixed(2)} A${r} ${r} 0 ${large} ${a1 > a0 ? 1 : 0} ${x1.toFixed(2)} ${y1.toFixed(2)}`;
}

export function knob(o: KnobOpts): HTMLElement {
  const id = `kg${gid++}`;
  let v = o.value;
  const frac = (x: number) => (x - o.min) / (o.max - o.min);
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 100 100');
  svg.setAttribute('class', 'kn-ring');
  svg.innerHTML = `<defs><linearGradient id="${id}" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#3ff5ec"/><stop offset="1" stop-color="#a184ff"/></linearGradient></defs>`;
  const track = document.createElementNS(NS, 'path');
  track.setAttribute('d', arc(50, 50, 44, START, START + SWEEP));
  track.setAttribute('class', 'kn-track');
  const val = document.createElementNS(NS, 'path');
  val.setAttribute('class', 'kn-val');
  val.setAttribute('stroke', `url(#${id})`);
  const ticks = document.createElementNS(NS, 'g');
  ticks.setAttribute('class', 'kn-ticks');
  for (let i = 0; i <= 10; i++) {
    const a = ((START + (SWEEP * i) / 10) * Math.PI) / 180;
    const l = document.createElementNS(NS, 'line');
    l.setAttribute('x1', String(50 + 37 * Math.sin(a))); l.setAttribute('y1', String(50 - 37 * Math.cos(a)));
    l.setAttribute('x2', String(50 + 34 * Math.sin(a))); l.setAttribute('y2', String(50 - 34 * Math.cos(a)));
    ticks.append(l);
  }
  svg.append(track, ticks, val);
  const cap = h('span', { class: 'kn-cap' }, h('span', { class: 'kn-dot' }));
  // ay-nostop: the site's soft-scroll script (ayra-smooth.js) leaves wheel turns on the knob alone,
  // otherwise turning a knob with the wheel also scrolled the whole page
  const body = h('div', { class: 'kn-body ay-nostop', role: 'slider', tabindex: o.disabled ? -1 : 0, 'aria-label': o.label, 'aria-valuemin': o.min, 'aria-valuemax': o.max });
  body.append(svg, cap);
  const out = h('output', { class: 'kn-out' });
  const el = h('div', { class: `kn kn-${o.size ?? 'md'}${o.disabled ? ' dis' : ''}` }, body, h('span', { class: 'kn-lab' }, o.label), out);

  const paint = () => {
    const f = frac(v);
    const zero = o.bipolar ? START + SWEEP * frac(0) : START;
    const at = START + SWEEP * f;
    val.setAttribute('d', Math.abs(at - zero) < 0.5 ? '' : arc(50, 50, 44, Math.min(zero, at), Math.max(zero, at)));
    cap.style.transform = `rotate(${at}deg)`;
    out.textContent = o.fmt(v);
    body.setAttribute('aria-valuenow', String(v));
    body.setAttribute('aria-valuetext', o.fmt(v));
    el.style.setProperty('--glow', String(0.25 + f * 0.75));
  };
  const snap = (x: number) => Math.min(o.max, Math.max(o.min, Math.round(x / o.step) * o.step));
  const commit = () => o.onChange(Number(v.toFixed(4)));
  paint();
  if (o.disabled) return el;

  let drag: { y: number; v: number } | null = null;
  body.addEventListener('pointerdown', (e) => { drag = { y: e.clientY, v }; body.setPointerCapture(e.pointerId); el.classList.add('active'); e.preventDefault(); });
  body.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const range = o.max - o.min;
    const nv = snap(drag.v + ((drag.y - e.clientY) / (e.shiftKey ? 600 : 160)) * range);
    if (nv !== v) { v = nv; paint(); }
  });
  const end = () => { if (!drag) return; const changed = v !== drag.v; drag = null; el.classList.remove('active'); if (changed) commit(); };
  body.addEventListener('pointerup', end);
  body.addEventListener('pointercancel', end);
  let wheelT = 0;
  body.addEventListener('wheel', (e) => {
    if (performance.now() - lastScroll < 400) return;
    e.preventDefault();
    v = snap(v + (e.deltaY < 0 ? 1 : -1) * o.step * (e.shiftKey ? 1 : Math.max(1, Math.round((o.max - o.min) / o.step / 40))));
    paint(); clearTimeout(wheelT); wheelT = window.setTimeout(commit, 350);
  }, { passive: false });
  body.addEventListener('keydown', (e) => {
    const k = e.key; let d = 0;
    if (k === 'ArrowUp' || k === 'ArrowRight') d = 1; else if (k === 'ArrowDown' || k === 'ArrowLeft') d = -1;
    else if (k === 'PageUp') d = 10; else if (k === 'PageDown') d = -10;
    else if (k === 'Home') { v = o.min; paint(); commit(); e.preventDefault(); return; }
    else if (k === 'End') { v = o.max; paint(); commit(); e.preventDefault(); return; }
    if (!d) return;
    e.preventDefault(); v = snap(v + d * o.step); paint(); clearTimeout(wheelT); wheelT = window.setTimeout(commit, 300);
  });
  body.addEventListener('dblclick', () => { v = o.reset ?? (o.bipolar ? 0 : o.min); paint(); commit(); });
  return el;
}

/** A lit push switch (LED + label). */
export function led(label: string, on: boolean, set: (v: boolean) => void, opts: { hint?: string; disabled?: boolean; color?: 'cyan' | 'amber' | 'rose' | 'green' } = {}): HTMLElement {
  const b = h('button', { type: 'button', class: `led led-${opts.color ?? 'cyan'}${on ? ' on' : ''}`, 'aria-pressed': String(on), disabled: opts.disabled, title: opts.hint ?? '' },
    h('span', { class: 'led-lamp', 'aria-hidden': 'true' }), h('span', { class: 'led-t' }, label));
  b.addEventListener('click', () => set(!on));
  return b;
}

/** A vertical 3D fader (for the 10-band EQ). */
export function fader(label: string, value: number, min: number, max: number, step: number, set: (v: number) => void, disabled = false): HTMLElement {
  const i = h('input', { type: 'range', min, max, step, value, disabled, 'aria-label': label, class: 'fd-in' }) as HTMLInputElement;
  const o = h('output', { class: 'fd-out' }, value.toFixed(1));
  i.addEventListener('input', () => { o.textContent = Number(i.value).toFixed(1); });
  i.addEventListener('change', () => set(Number(i.value)));
  i.addEventListener('dblclick', () => { i.value = '0'; o.textContent = '0.0'; set(0); });
  return h('div', { class: `fd${disabled ? ' dis' : ''}` }, o, h('div', { class: 'fd-slot' }, i), h('span', { class: 'fd-lab' }, label));
}
