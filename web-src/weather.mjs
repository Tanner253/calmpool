// the hero's weather. The big number is always the fee a small sell pays right now (home.mjs writes it);
// this file never touches it. What it does play is one example storm: the sky darkens, the rain comes and
// a labelled chip beside the number runs the pool's own fee rule through the storm, up and back down.
// It plays once per visit, and again when the chip is tapped. A real panic brings the storm for real, and
// it stays until the fee settles. With reduced motion the scene is still, and the chip switches the two.
import { feeOf } from '../client/math.mjs';
import { reduced } from './ui.mjs';
import { feePct } from './fee-format.mjs';

export const STORM = 8.2; // seconds, from the first cloud to the last
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
// the example's strength at t seconds: builds to 1.8, holds to 4.6, clears by 6.9, then calm for good
export const stormOf = (t) => (t <= 0 || t >= 6.9 ? 0 : t < 1.8 ? smooth(0, 1.8, t) : t < 4.6 ? 1 : 1 - smooth(4.6, 6.9, t));
// the example's fee at a storm strength: the rule's own answer, from calm to the volatility where it peaks
export function stormFee(rule) {
  const top = (rule.vol?.[rule.vol.length - 1]?.x || 20000) * 1.05;
  let peak = 0, pv = 0;
  for (let i = 0; i <= 240; i++) { const v = Math.round((i / 240) * top), f = feeOf(rule, v, 0, 'a2b'); if (f > pv) { pv = f; peak = v; } }
  return (s) => feeOf(rule, Math.round(s ** 1.5 * peak), 0, 'a2b');
}
export const REAL_STORM_PPM = 10_000; // a sell at 1% or more is a panic (home.mjs PANIC_PPM)

export function heroWeather({ water, rule, hero }) {
  const $ = (id) => document.getElementById(id);
  const chip = $('wx-play'), words = $('wx-l'), num = $('wx-fee');
  const still = reduced(), feeAt = stormFee(rule);
  let t = STORM, last = 0, raf = 0, ink = 0, real = false, base = 0, shown = '', lastText = 0, visible = true, stillOn = false;

  function say(on) {
    chip.classList.toggle('on', on);
    num.hidden = !on;
    words.textContent = on ? 'example storm: a sell would pay' : 'play an example storm';
    if (still) chip.setAttribute('aria-pressed', String(on));
  }
  function paint(rain, tint, chop, fs, now) {
    // as the storm clears, sunlight breaks through in shafts
    const rays = still || t < 4.6 || t > 7.8 ? 0 : Math.sin((Math.PI * (t - 4.6)) / 3.2);
    water.weather({ rain, chop, tint, rays });
    hero.style.setProperty('--wx', tint.toFixed(3));
    hero.style.setProperty('--heat', tint.toFixed(3));
    hero.style.setProperty('--ink-k', ink.toFixed(3));
    hero.style.setProperty('--gp', smooth(0.45, 0.95, fs).toFixed(3));
    hero.style.setProperty('--gc', (1 - smooth(0.05, 0.55, fs)).toFixed(3));
    // the chip's text changes at most about fifteen times a second
    const txt = feePct(feeAt(fs));
    if (txt !== shown && (still || now - lastText > 66)) { shown = txt; lastText = now; num.textContent = txt; }
  }
  function frame(ts) {
    raf = 0;
    if (!visible || document.hidden) { last = 0; return; }
    const dt = Math.min(0.1, (ts - (last || ts)) / 1000);
    last = ts;
    const was = t < STORM;
    if (was) t = Math.min(STORM, t + dt);
    if (was && t >= STORM) say(false);
    base += Math.sign((real ? 1 : 0) - base) * Math.min(Math.abs((real ? 1 : 0) - base), dt / 1.6);
    const at = (lag) => Math.max(base, stormOf(t - lag));
    const tint = at(0.25);
    // the words change ink in about a tenth of a second, early, while the sky is still bright and their own dark
    // shade can carry them: they are never grey on a grey sky
    const want = tint > 0.16 ? 1 : 0;
    ink += Math.sign(want - ink) * Math.min(Math.abs(want - ink), dt / 0.1);
    paint(at(0), tint, at(0.45), at(0.55), ts);
    if (t < STORM || base !== (real ? 1 : 0) || ink !== want) raf = requestAnimationFrame(frame); else last = 0;
  }
  const wake = () => { if (!raf && !still && visible && !document.hidden) raf = requestAnimationFrame(frame); };
  function hold(on) { const k = on || real ? 1 : 0; ink = k; paint(k, k, k, k, performance.now()); }
  function play() {
    if (real) return;
    if (still) { stillOn = !stillOn; say(stillOn); hold(stillOn); return; }
    if (t < STORM) return;
    t = 0; say(true); wake();
  }

  chip.hidden = false; chip.disabled = false;
  say(false);
  chip.addEventListener('click', play);
  if (still) hold(false); else paint(0, 0, 0, 0, performance.now());
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; wake(); }, { threshold: 0.05 }).observe(hero);
  document.addEventListener('visibilitychange', wake);
  return {
    play,
    // once per visit, a moment after the real number has landed, and only while the hero is what's on screen
    once(ms = 1800) {
      let seen = false;
      try { seen = Boolean(sessionStorage.getItem('calm.storm')); } catch {}
      if (still || seen) return;
      setTimeout(() => {
        if (!visible || document.hidden || scrollY > 80 || document.querySelector('dialog[open], .tour:not([hidden])')) return;
        try { sessionStorage.setItem('calm.storm', '1'); } catch {}
        play();
      }, ms);
    },
    // the real fee: at 1% and up the storm is real, the chip has nothing to pretend
    now(ppm) {
      const r = ppm >= REAL_STORM_PPM;
      if (r === real) return;
      real = r;
      if (r) { t = STORM; stillOn = false; say(false); }
      chip.hidden = r;
      if (still) hold(false); else wake();
    },
  };
}
