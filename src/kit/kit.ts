/* Small DOM helpers (same style as the Vynoriq tools suite). Text always goes in as text nodes. */
import './kit.css';
import '@fontsource/noto-nastaliq-urdu/400.css';
import '@fontsource/noto-nastaliq-urdu/700.css';

export type Kid = Node | string | number | null | undefined | false;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string | number | boolean | undefined | null> = {}, ...kids: Kid[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null && v !== false) el.setAttribute(k, v === true ? '' : String(v));
  for (const c of kids) if (c !== null && c !== undefined && c !== false) el.append(typeof c === 'number' ? String(c) : c);
  return el;
}

export function on<T extends EventTarget>(el: T, ev: string, fn: (e: Event) => void, opts?: AddEventListenerOptions): T {
  el.addEventListener(ev, fn, opts);
  return el;
}

const SVGNS = 'http://www.w3.org/2000/svg';
export function svg(tag: string, attrs: Record<string, string | number> = {}, ...kids: (SVGElement | string)[]): SVGElement {
  const el = document.createElementNS(SVGNS, tag) as SVGElement;
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  for (const c of kids) el.append(c);
  return el;
}

const ICONS: Record<string, string> = {
  back: 'M15 6l-6 6 6 6', upload: 'M12 16V4|M7 9l5-5 5 5|M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3',
  download: 'M12 4v12|M7 11l5 5 5-5|M4 20h16', trash: 'M4 7h16|M10 11v6|M14 11v6|M6 7l1 13h10l1-13|M9 7V4h6v3',
  check: 'M5 12.5l4.5 4.5L19 7.5', close: 'M6 6l12 12|M18 6L6 18', lock: 'M6 11h12v9H6z|M8.5 11V8a3.5 3.5 0 0 1 7 0v3',
  copy: 'M9 9h11v11H9z|M5 15H4V4h11v1', alert: 'M12 4l9 16H3z|M12 10v4|M12 17h.01',
  play: 'M7 5v14l12-7z', pause: 'M7 5h3v14H7z|M14 5h3v14h-3z', stop: 'M6 6h12v12H6z', loop: 'M17 2l3 3-3 3|M4 11V9a4 4 0 0 1 4-4h12|M7 22l-3-3 3-3|M20 13v2a4 4 0 0 1-4 4H4',
  undo: 'M9 14L4 9l5-5|M4 9h11a5 5 0 0 1 0 10h-3', redo: 'M15 14l5-5-5-5|M20 9H9a5 5 0 0 0 0 10h3',
  mic: 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3z|M19 11a7 7 0 0 1-14 0|M12 18v3',
  eraser: 'M16 3l5 5-11 11H5l-2-2z|M9 9l6 6', zin: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z|M21 21l-4.3-4.3|M11 8v6|M8 11h6',
  zout: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z|M21 21l-4.3-4.3|M8 11h6', wand: 'M15 4V2|M15 16v-2|M8 9h2|M20 9h2|M17.8 11.8L19 13|M17.8 6.2L19 5|M12.2 6.2L11 5|M3 21l9-9',
  file: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z|M14 3v5h5', video: 'M3 6h12v12H3z|M15 10l6-3v10l-6-3',
  plus: 'M12 5v14|M5 12h14', share: 'M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7|M16 6l-4-4-4 4|M12 2v13',
};
export function icon(name: string, size = 18): SVGElement {
  const g = svg('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.9, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', class: 'ico' });
  for (const d of (ICONS[name] ?? '').split('|')) if (d) g.append(svg('path', { d }));
  return g;
}

const toastBox = h('div', { class: 'k-toasts', role: 'status', 'aria-live': 'polite' });
export function toastHost(): HTMLElement { return toastBox; }
export function toast(msg: string, kind: 'ok' | 'bad' = 'ok') {
  const t = h('div', { class: `k-toast ${kind}` }, icon(kind === 'ok' ? 'check' : 'alert', 17), h('span', {}, msg));
  toastBox.append(t);
  setTimeout(() => t.classList.add('out'), 4200);
  setTimeout(() => t.remove(), 4700);
}

export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

export function pickFiles(accept: string, multiple = true): Promise<File[]> {
  return new Promise((res) => {
    const i = h('input', { type: 'file', accept, multiple, class: 'k-sr' });
    on(i, 'change', () => { res([...(i.files ?? [])]); i.remove(); });
    document.body.append(i); i.click();
  });
}

export function btn(label: Kid | Kid[], fn: () => void, cls = '', attrs: Record<string, string | boolean | undefined> = {}): HTMLButtonElement {
  return on(h('button', { type: 'button', class: `k-btn ${cls}`, ...attrs }, ...(Array.isArray(label) ? label : [label])), 'click', fn) as HTMLButtonElement;
}

export const store = {
  get(k: string): string | null { try { return localStorage.getItem(k); } catch { return null; } },
  set(k: string, v: string) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
  del(k: string) { try { localStorage.removeItem(k); } catch { /* ignore */ } },
  json<T>(k: string, d: T): T { try { const v = localStorage.getItem(k); return v ? (JSON.parse(v) as T) : d; } catch { return d; } },
};

export function fmtTime(s: number, tenths = true): string {
  if (!isFinite(s) || s < 0) s = 0;
  const m = Math.floor(s / 60), r = s - m * 60;
  return `${m}:${(tenths ? r.toFixed(1) : Math.floor(r).toString()).padStart(tenths ? 4 : 2, '0')}`;
}
