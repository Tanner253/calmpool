// shared by every calm page: the demo flag, the "demo data" label, the mark, number formatting,
// tweens and the reduced-motion switch.
export const $ = (id) => document.getElementById(id);
export const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
/* global __CALM_DEPLOYMENT__ */
// a link on the explorer for this build's cluster: kind 'tx' or 'address'
export const exUrl = (kind, id) => `https://explorer.solana.com/${kind}/${id}${typeof __CALM_DEPLOYMENT__ !== 'undefined' && __CALM_DEPLOYMENT__.cluster === 'mainnet' ? '' : '?cluster=devnet'}`;

// demo mode is a Vercel env var (CALM_DEMO) read at request time through /api/config, so flipping it
// needs no rebuild. If the flag can't be read the site shows the demo, labelled as such.
// seconds per slot, measured once per load from the cluster's recent performance samples (the relay
// allows getRecentPerformanceSamples); 0.4 s if it can't be read. mainnet runs nearer 0.22 s, so a
// fixed 0.4 would overstate every wait
let slotP = null;
export const slotSec = () => (slotP ||= fetch('/api/rpc', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getRecentPerformanceSamples', params: [6] }) })
  .then((r) => r.json()).then((j) => {
    const s = j.result || [], n = s.reduce((a, x) => a + x.numSlots, 0), t = s.reduce((a, x) => a + x.samplePeriodSecs, 0);
    const v = n ? t / n : 0.4;
    return v > 0.05 && v < 2 ? v : 0.4;
  }).catch(() => 0.4));
let cfg = null;
export async function config() {
  if (cfg) return cfg;
  /* global __CALM_DEPLOYMENT__ */
  for (let i = 0; i < 2 && !cfg; i++) {
    try {
      const r = await fetch('/api/config', { cache: 'no-store', signal: AbortSignal.timeout?.(4000) });
      if (!r.ok) throw new Error(String(r.status));
      const j = await r.json();
      // the x link comes from the env at request time, so setting CALM_X_URL needs no rebuild
      cfg = { demo: j.demo !== false, x: j.x || null };
    } catch {}
  }
  // a mainnet build is never the demo, whatever the env says: no demo label beside the real ca
  if (cfg && typeof __CALM_DEPLOYMENT__ !== 'undefined' && __CALM_DEPLOYMENT__.cluster === 'mainnet') cfg.demo = false;
  // unreadable: a mainnet build stays live (never the demo beside the real ca), any other shows the demo
  cfg ||= { demo: (typeof __CALM_DEPLOYMENT__ === 'undefined' ? 'devnet' : __CALM_DEPLOYMENT__.cluster) !== 'mainnet' };
  return cfg;
}

export function demoLabel(on, note) {
  document.documentElement.dataset.demo = on ? 'on' : 'off';
  for (const el of document.querySelectorAll('[data-demo-label]')) {
    el.hidden = !on;
    if (on && note) el.title = note;
  }
  const btn = $('demo-pill');
  if (!btn || !on) return;
  const tip = $('demo-tip');
  if (note && tip) tip.textContent = note;
  btn.onclick = () => { const open = btn.getAttribute('aria-expanded') !== 'true'; btn.setAttribute('aria-expanded', String(open)); tip.hidden = !open; };
  document.addEventListener('click', (e) => { if (!btn.contains(e.target) && !tip.contains(e.target)) { btn.setAttribute('aria-expanded', 'false'); tip.hidden = true; } });
}

/* ── numbers ───────────────────────────────────────────────────────── */
export { feePct as pct } from './fee-format.mjs';
export function num(v, max = 2) {
  const a = Math.abs(v);
  if (a >= 1e9) return `${(v / 1e9).toFixed(a >= 1e10 ? 1 : 2)}b`;
  if (a >= 1e6) return `${(v / 1e6).toFixed(a >= 1e7 ? 1 : 2)}m`;
  if (a >= 1e4) return `${(v / 1e3).toFixed(1)}k`;
  return v.toLocaleString('en-US', { maximumFractionDigits: a < 1 ? Math.max(max, 3) : a < 100 ? max : 0 });
}
// a sol amount, fees included: an exact zero reads "0 sol", and under 0.001 it keeps two significant
// figures (a 0.00011 sol fee must not round to 0)
export const tinySol = (v, fmt) => {
  if (!v) return '0 sol';
  if (Math.abs(v) < 0.001) return `${v.toLocaleString('en-US', { maximumSignificantDigits: 2 })} sol`;
  return fmt ? fmt(v) : `${num(v)} sol`;
};
export const sol = (v, max) => tinySol(v, (x) => `${num(x, max)} sol`);
export const ago = (ms) => {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  return s < 3 ? 'now' : s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m` : s < 86400 ? `${Math.floor(s / 3600)}h` : `${Math.floor(s / 86400)}d`;
};

/* ── motion ────────────────────────────────────────────────────────── */
const ease = (t) => 1 - (1 - t) ** 3;
const tweens = new WeakMap();
// count a number up or down to its new value, written by fmt
export function tween(el, to, fmt, ms = 700) {
  if (!el) return;
  const prev = tweens.get(el);
  const from = prev ? prev.cur : to;
  if (prev) cancelAnimationFrame(prev.raf);
  if (reduced() || from === to || !Number.isFinite(from)) { el.textContent = fmt(to); tweens.set(el, { cur: to }); return; }
  const t0 = performance.now();
  const st = { cur: from };
  tweens.set(el, st);
  const step = (now) => {
    const k = Math.min(1, Math.max(0, (now - t0) / ms)); // a frame can carry a time from before t0
    st.cur = from + (to - from) * ease(k);
    el.textContent = fmt(st.cur);
    if (k < 1) st.raf = requestAnimationFrame(step);
  };
  st.raf = requestAnimationFrame(step);
}

// run once when an element first scrolls into view
export function onView(el, fn, margin = '0px 0px -12% 0px') {
  if (!el) return;
  if (!('IntersectionObserver' in window)) { fn(); return; }
  const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { io.disconnect(); fn(); } }, { rootMargin: margin });
  io.observe(el);
}
// reveal sections as they arrive
export function reveals() {
  const els = document.querySelectorAll('.reveal');
  if (reduced() || !('IntersectionObserver' in window)) { for (const e of els) e.classList.add('in'); return; }
  const io = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }, { rootMargin: '0px 0px -8% 0px' });
  for (const e of els) io.observe(e);
}

/* ── the line: flat when calm, jagged in a panic ───────────────────── */
const ZIG = [0, -0.9, 0.7, -0.4, 1, -0.8, 0.5, -1, 0.8, -0.3, 0.9, -0.6, 0.4, -0.9, 0.6, 0];
export const heatOf = (ppm, min = 1000) => Math.max(0, Math.min(1, Math.log(Math.max(ppm, min) / min) / Math.log(100)));
export function linePath(heat, w = 296, h = 34) {
  if (heat < 0.02) return `M2 ${h / 2} L${w + 2} ${h / 2}`;
  const amp = (h / 2 - 2) * Math.min(1, 0.2 + heat * 1.1);
  return ZIG.map((z, i) => `${i ? 'L' : 'M'}${(2 + (w * i) / (ZIG.length - 1)).toFixed(1)} ${(h / 2 + z * amp).toFixed(1)}`).join(' ');
}
export function markPath(heat) {
  // the mark is a waterline: flat when calm, jagged in a panic
  if (heat < 0.02) return 'M10 62 L90 62';
  const z = [0, -1, 0.8, -0.7, 1, -0.9, 0.6, -0.8, 0.7, 0];
  const a = 10 * Math.min(1, 0.3 + heat * 1.1);
  return z.map((v, i) => `${i ? 'L' : 'M'}${(10 + (80 * i) / (z.length - 1)).toFixed(1)} ${(62 + v * a).toFixed(1)}`).join(' ');
}
export function setMark(heat) {
  const m = $('mark-line');
  if (m) m.setAttribute('d', markPath(heat));
}

/** Whether a paste that was not into a box is meant for this one: nothing else takes it, and the part of the page it belongs to is in view. */
export function pasteFor(e, within) {
  if (e.target.closest?.('input, textarea, dialog, [contenteditable]')) return false;
  const r = within?.getBoundingClientRect();
  return !r || (r.top < innerHeight * 0.6 && r.bottom > innerHeight * 0.4);
}

export function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}
export const svgEl = (tag, attrs = {}) => {
  const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
};
