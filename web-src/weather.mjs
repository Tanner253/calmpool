// the hero's weather: the first screen cycles storm → calm → storm about every ten seconds, so the
// idea lands before anyone reads a word. One storm value (1 = storm, 0 = calm) runs on eased curves;
// the rain leads, the tint and the waves follow a beat later, and the fee follows the volatility.
// The big number is then an illustration: the real fee rule's answer to the simulated volatility,
// captioned as such, while the actual fee stays in the note and the dock. With reduced motion the
// scene holds a still calm frame and a small storm/calm toggle shows the two.
import { feeOf } from '../client/math.mjs';
import { reduced, linePath } from './ui.mjs';

const CYCLE = 10, ENDS = 3 * CYCLE + 6;
let done = false;
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
// storm 0-3s, easing out to 4.5s, calm to 8s, easing in to 9.5s, storm again
export function stormOf(t) {
  const u = ((t % CYCLE) + CYCLE) % CYCLE;
  return u < 3 ? 1 : u < 4.5 ? 1 - smooth(3, 4.5, u) : u < 8 ? 0 : u < 9.5 ? smooth(8, 9.5, u) : 1;
}
const fmt = (pct) => `${pct.toFixed(pct >= 10 ? 0 : pct >= 1 ? 1 : 2)}%`;

export function heroWeather({ water, rule, hero }) {
  const $ = (id) => document.getElementById(id);
  let prevFs = null, goingUp = true;
  const big = $('fee-v'), label = $('fee-k'), line = $('fee-line');
  const still = reduced();
  // the fee at a storm level: the volatility rises from calm to where the rule's fee peaks
  const top = (rule.vol?.[rule.vol.length - 1]?.x || 20000) * 1.05;
  let peak = 0, pv = 0;
  for (let i = 0; i <= 240; i++) { const v = Math.round((i / 240) * top), f = feeOf(rule, v, 0, 'a2b'); if (f > pv) { pv = f; peak = v; } }
  const feeAt = (st) => feeOf(rule, Math.round(st ** 1.5 * peak), 0, 'a2b');
  hero.classList.add('wx');
  let t = 0, last = 0, raf = 0, on = false, shown = '', lastText = 0, cap = null;

  function paint(st, now) {
    const rainS = st;
    const tint = stormOf(t - 0.25), chop = stormOf(t - 0.45), feeS = stormOf(t - 0.55);
    const S = still ? st : null;
    // as the storm clears, sunlight breaks through in shafts
    const u = ((t % CYCLE) + CYCLE) % CYCLE;
    const rays = S != null ? 0 : u > 2.6 && u < 5.8 ? Math.sin((Math.PI * (u - 2.6)) / 3.2) : 0;
    water.weather({ rain: S ?? rainS, chop: S ?? chop, tint: S ?? tint, rays });
    const k = S ?? tint;
    hero.style.setProperty('--wx', k.toFixed(3));
    hero.style.setProperty('--heat', k.toFixed(3));
    // the words switch ink quickly around the middle, so they never sit grey on a grey sky
    hero.style.setProperty('--ink-k', smooth(0.38, 0.62, k).toFixed(3));
    const fs = S ?? feeS;
    hero.style.setProperty('--gp', smooth(0.45, 0.95, fs).toFixed(3));
    hero.style.setProperty('--gc', (1 - smooth(0.05, 0.55, fs)).toFixed(3));
    // the number tweens with the curve; its text changes at most about fifteen times a second
    const txt = fmt(feeAt(fs) / 10000);
    if (txt !== shown && (still || now - lastText > 66)) { shown = txt; lastText = now; big.textContent = txt; line?.setAttribute('d', linePath(k, 296, 34)); }
    // the label says what the number is: the storm's top, the quiet floor, or the fee on its way between
    const dir = fs - (prevFs ?? fs); prevFs = fs;
    if (Math.abs(dir) > 1e-5) goingUp = dir > 0;
    const f = feeAt(fs), f0 = feeAt(0), fTop = feeAt(1);
    const c = f >= fTop * 0.985 ? 'a panic sell in a storm pays up to' : f <= f0 * 1.04 ? 'on a quiet chart, a sell pays' : goingUp ? 'the fee as it builds' : 'the fee as it calms';
    if (c !== cap) { cap = c; label.textContent = c; }
  }
  function frame(ts) {
    raf = 0;
    if (!on) return;
    const dt = Math.min(0.1, (ts - (last || ts)) / 1000);
    last = ts;
    t += dt;
    // three storms, then it rests on the calm frame until the hero is scrolled away and back
    if (t >= ENDS) { t = ENDS; paint(0, ts); done = true; return; }
    paint(stormOf(t), ts);
    raf = requestAnimationFrame(frame);
  }
  function play(v) {
    on = v && !still && !document.hidden;
    if (on && !raf) { last = 0; raf = requestAnimationFrame(frame); }
  }

  if (still) {
    // a still calm frame, and a toggle to see the storm
    const tog = $('wx-tog');
    if (tog) {
      tog.hidden = false;
      for (const b of tog.querySelectorAll('button')) b.onclick = () => {
        const st = b.dataset.wx === 'storm' ? 1 : 0;
        for (const x of tog.querySelectorAll('button')) x.setAttribute('aria-pressed', String(x === b));
        paint(st, performance.now());
      };
    }
    paint(0, performance.now());
    return { active: () => true, refresh: () => paint(0, performance.now()) };
  }
  paint(1, performance.now());
  let visible = true;
  new IntersectionObserver((es) => { const was = visible; visible = es[0].isIntersecting; if (visible && !was && done) { t = 0; done = false; } play(visible); }, { threshold: 0.05 }).observe(hero);
  document.addEventListener('visibilitychange', () => play(visible));
  play(true);
  return { active: () => true, get storm() { return stormOf(t); } };
}
