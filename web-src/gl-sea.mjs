// the hero's sea, in WebGL: the camera sits at water level and looks at the horizon, which is the
// brand's line. Above it a dusk sky with a low moon; below it the sea, shaded per pixel with swell,
// a fresnel reflection of the sky, the moon's glitter path, and the fee number mirrored in the water.
// Every trade falls as a drop and leaves real rings on the surface (analytic ripples in world space,
// so they spread as ellipses in perspective); a panic falls like a red boulder. The pointer leaves a
// wake. A 2D canvas on top draws the falling drops and the spray. Without WebGL the old 2D water
// stands in. Sleeps off screen and in hidden tabs; with reduced motion it draws one still frame.
import { reduced } from './ui.mjs';
import { createWater } from './water.mjs';

const CAMH = 1.0, F = 1.15;
const VS = `attribute vec2 p; varying vec2 v; void main(){ v = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`;
const FS = (N) => `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
#define N ${N}
varying vec2 v;
uniform float uT, uHeat, uChop, uAspect, uHor, uSunX, uResY, uStorm, uDay, uRays, uIsle;
uniform vec4 uR[N];
uniform sampler2D uTx;
const float CAMH = ${CAMH.toFixed(2)};
const float F = ${F.toFixed(2)};

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
// calm is a bright holiday day with the sun up; a storm is night
vec3 sunDir() { return normalize(vec3((uSunX - 0.5) * uAspect, mix(0.075, 0.2, uDay), F)); }
const vec3 SUND = vec3(1.0, 0.93, 0.74);
// the day sky: deep blue overhead to a pale warm haze at the horizon, a warm sun, soft white clouds
vec3 daySky(vec3 d, bool clouds) {
  float e = max(d.y, 0.0);
  vec3 c = mix(vec3(0.80, 0.89, 0.95), vec3(0.36, 0.64, 0.90), smoothstep(0.0, 0.13, e));
  c = mix(c, vec3(0.13, 0.40, 0.78), smoothstep(0.12, 0.62, e));
  vec3 sd = sunDir();
  float s = max(dot(d, sd), 0.0);
  c += SUND * (smoothstep(0.99955, 0.99972, s) * 2.6 + pow(s, 260.0) * 0.5 + pow(s, 26.0) * 0.12 + pow(s, 5.0) * 0.04);
  if (clouds && e > 0.004) {
    vec2 q = d.xz / (d.y + 0.03) * 0.2 + vec2(uT * 0.008, 0.0);
    float n = noise(q * 3.0) * 0.55 + noise(q * 7.0) * 0.3 + noise(q * 15.0) * 0.15;
    float cl = smoothstep(0.6, 0.84, n) * smoothstep(0.012, 0.08, e) * (1.0 - smoothstep(0.32, 0.7, e));
    vec3 cc = mix(vec3(0.78, 0.84, 0.92), vec3(1.0, 0.99, 0.97), smoothstep(0.62, 0.9, n)) + SUND * pow(s, 8.0) * 0.12;
    c = mix(c, cc, cl * 0.9);
  }
  return c;
}
vec3 skyCol(vec3 d, bool clouds) {
  float e = max(d.y, 0.0);
  vec3 zen = mix(vec3(0.018, 0.045, 0.085), vec3(0.07, 0.012, 0.02), uHeat);
  vec3 mid = mix(vec3(0.07, 0.16, 0.25), vec3(0.32, 0.05, 0.07), uHeat);
  vec3 hor = mix(vec3(0.36, 0.55, 0.70), vec3(0.95, 0.30, 0.28), uHeat);
  vec3 c = mix(hor, mid, smoothstep(0.0, 0.10, e));
  c = mix(c, zen, smoothstep(0.08, 0.55, e));
  vec3 sd = sunDir();
  float s = max(dot(d, sd), 0.0);
  vec3 sc = mix(vec3(0.85, 0.93, 1.0), vec3(1.0, 0.55, 0.5), uHeat);
  c += sc * (smoothstep(0.99993, 0.99996, s) * 2.2 + pow(s, 400.0) * 0.35 + pow(s, 40.0) * 0.10 + pow(s, 6.0) * 0.06) * (1.0 - uStorm * 0.85);
  if (clouds && e > 0.004) {
    vec2 q = d.xz / (d.y + 0.03) * 0.22 + vec2(uT * (0.006 + uStorm * 0.03), 0.0);
    float n = noise(q * 3.0) * 0.55 + noise(q * 7.0) * 0.3 + noise(q * 15.0) * 0.15;
    float cl = smoothstep(0.52 - uStorm * 0.3, 0.85 - uStorm * 0.2, n) * smoothstep(0.004, 0.06, e) * (1.0 - smoothstep(0.22 + uStorm * 0.5, 0.6 + uStorm * 0.4, e));
    vec3 lit = mix(vec3(0.16, 0.26, 0.36), vec3(0.42, 0.10, 0.12), uHeat) + sc * pow(s, 6.0) * 0.35 * (1.0 - uStorm);
    lit = mix(lit, vec3(0.10, 0.06, 0.08), uStorm * 0.7);
    c = mix(c, lit, cl * (0.55 + uStorm * 0.35));
  }
  // a storm: the whole sky darker, a cold grey-red veil
  c = mix(c, c * vec3(0.42, 0.37, 0.43) + vec3(0.025, 0.006, 0.01), uStorm * 0.9);
  if (uDay > 0.001) {
    vec3 dc = daySky(d, clouds);
    // the weather breaking: shafts of sunlight through the parting clouds
    if (clouds && uRays > 0.001) {
      vec3 sd = sunDir();
      vec2 rel = d.xy / d.z - sd.xy / sd.z;
      float a = atan(rel.y, rel.x);
      float r = noise(vec2(a * 9.0, uT * 0.15)) * noise(vec2(a * 23.0, 3.0));
      dc += SUND * pow(r, 2.0) * exp(-length(rel) * 2.6) * uRays * 0.5;
    }
    c = mix(c, dc, uDay);
  }
  return c;
}
// the surface's slope at world point p: swell plus every live ripple. r accumulates the red ones.
vec2 slope(vec2 p, float fp, out float red, out float foam, out float ring) {
  vec2 g = vec2(0.0);
  float ch = 1.0 + uChop * 2.0;
  float t = uT;
  #define W(dx, dz, k, a, s) { vec2 dd = normalize(vec2(dx, dz)); float kk = k; float aa = a * smoothstep(1.6, 0.4, kk * fp); g += dd * kk * aa * cos(dot(dd, p) * kk + t * s); }
  W(0.2, 1.0, 1.1, 0.050, 0.9)
  W(-0.5, 0.85, 1.9, 0.026, 1.25)
  W(0.7, 0.6, 3.3, 0.012 * ch, 1.7)
  W(-0.2, 1.0, 5.7, 0.006 * ch, 2.3)
  W(0.9, -0.3, 9.1, 0.0035 * ch, 2.9)
  W(-0.8, 0.4, 14.3, 0.0018 * ch, 3.6)
  W(0.3, 0.95, 23.0, 0.0010 * ch, 4.6)
  red = 0.0; foam = 0.0; ring = 0.0;
  for (int i = 0; i < N; i++) {
    vec4 s = uR[i];
    float dt = t - s.z;
    if (s.w == 0.0 || dt < 0.0 || dt > 7.0) continue;
    vec2 dp = p - s.xy;
    float r = length(dp);
    float A = abs(s.w);
    float R = (0.55 + A * 0.9) * dt;               // the wavefront
    float x = r - R;
    float k = 15.0 / (1.0 + A * 1.2);
    float env = x > 0.0 ? exp(-x * x * 60.0) : exp(x * (2.6 - A * 0.9));
    float amp = A * 0.16 * exp(-dt * 0.5) / sqrt(1.0 + r * 2.0) * smoothstep(1.6, 0.4, k * fp);
    float d = -amp * k * sin(k * x) * env;
    g += d * dp / max(r, 0.001);
    float e = env * exp(-dt * 0.75) * min(A, 1.0) / sqrt(1.0 + r * 1.5);
    float lit = e * smoothstep(0.2, 1.0, sin(k * x)) * smoothstep(1.4, 0.3, k * fp * 0.5);
    if (s.w < 0.0) red += e; else ring += lit;
    foam += exp(-r * r * 30.0 / (A * A + 0.01)) * exp(-dt * 2.2) * A;
  }
  return g;
}
void main() {
  vec3 d = normalize(vec3((v.x - 0.5) * uAspect, v.y - uHor, F));
  vec3 col;
  if (d.y >= 0.0) {
    col = skyCol(d, true);
  } else {
    float z = CAMH * F / (uHor - v.y);
    vec2 p = vec2(CAMH * (v.x - 0.5) * uAspect / (uHor - v.y), z);
    float fp = z * z / (CAMH * F * uResY);         // a pixel's footprint on the water
    float red, foam, ring;
    vec2 g = slope(p, fp, red, foam, ring);
    vec3 n = normalize(vec3(-g.x, 1.0, -g.y));
    vec3 rd = reflect(d, n);
    rd.y = abs(rd.y);
    float fres = 0.02 + 0.98 * pow(1.0 - max(dot(-d, n), 0.0), 5.0);
    vec3 sky = skyCol(rd, false);
    vec3 deep = mix(vec3(0.006, 0.03, 0.05), vec3(0.05, 0.008, 0.015), uHeat);
    // by day: clear turquoise close in, deep blue further out
    vec3 deepD = mix(vec3(0.0, 0.33, 0.38), vec3(0.01, 0.15, 0.33), smoothstep(2.0, 28.0, z));
    deep = mix(deep, mix(deepD, vec3(0.22, 0.05, 0.07), uHeat * 0.6), uDay);
    // light inside the swell, where a slope faces us
    float sss = max(dot(n, normalize(vec3(-d.x, 0.25, -d.z))), 0.0);
    deep += mix(mix(vec3(0.02, 0.07, 0.10), vec3(0.12, 0.02, 0.03), uHeat), vec3(0.05, 0.42, 0.40), uDay) * pow(sss, 3.0) * 0.9;
    col = mix(deep, sky, fres);
    // the moon's glitter path
    vec3 sd = sunDir();
    float sp = max(dot(rd, sd), 0.0);
    vec3 sc = mix(vec3(0.85, 0.93, 1.0), vec3(1.0, 0.55, 0.5), uHeat);
    col += sc * (pow(sp, 1400.0) * 4.0 + pow(sp, 120.0) * 0.28) * (1.0 - uStorm * 0.9) * (1.0 - uDay);
    // by day: the sun's glints dancing on the swell
    float spark = smoothstep(0.5, 0.95, noise(p * vec2(26.0, 52.0) + vec2(uT * 1.7, -uT * 1.1)));
    col += SUND * (pow(sp, 700.0) * 9.0 * (0.25 + spark) + pow(sp, 70.0) * 0.32) * uDay;
    // a storm darkens the water too
    col *= 1.0 - uStorm * 0.5;
    // the fee number, mirrored in the water
    vec2 m = vec2(v.x, 2.0 * uHor - v.y) + vec2(g.x * 0.03, g.y * 0.012);
    vec4 tx = texture2D(uTx, m);
    float below = uHor - v.y;
    col += tx.rgb * (0.36 * (1.0 - smoothstep(0.0, 0.22, below)));
    // red rings where a panic landed, white where a drop hit
    col = mix(col, vec3(0.95, 0.22, 0.25), clamp(red * 0.5, 0.0, 0.55));
    col += vec3(0.75, 0.88, 1.0) * clamp(foam, 0.0, 1.0) * 0.45;
    col += mix(vec3(0.55, 0.75, 0.92), vec3(1.0, 0.5, 0.5), uHeat * 0.5) * clamp(ring, 0.0, 1.0) * 0.55;
    col += vec3(1.0, 0.35, 0.38) * clamp(red, 0.0, 1.0) * smoothstep(0.2, 1.0, red) * 0.4;
    // haze toward the horizon
    col = mix(col, skyCol(vec3(d.x, 0.0, d.z), false) * 0.9, smoothstep(8.0 - uStorm * 6.0, 70.0 - uStorm * 50.0, z) * (0.75 + uStorm * 0.15));
  }
  // a distant island on the horizon, hazy, by day
  if (uIsle > 0.0 && uDay > 0.01) {
    float dx = (v.x - uIsle) * uAspect;
    float h = 0.02 * exp(-dx * dx * 26.0) + 0.008 * exp(-pow(dx - 0.13, 2.0) * 140.0);
    float up = v.y - uHor;
    if (up > 0.0 && up < h) col = mix(col, vec3(0.42, 0.60, 0.66), uDay * 0.75 * smoothstep(0.0, 0.002, h - up));
  }
  // the brand's line: the horizon itself, a thin bright rule (by day, a calm blue one)
  float hl = exp(-pow((v.y - uHor) * uResY / 1.3, 2.0));
  col += mix(vec3(0.43, 0.61, 0.75), vec3(0.9, 0.28, 0.3), uHeat) * hl * 0.55 * (1.0 - uDay);
  col = mix(col, vec3(0.16, 0.40, 0.62), hl * 0.75 * uDay);
  // grade and dither
  col = pow(col, vec3(0.95));
  col += (hash(v * 913.0 + uT) - 0.5) / 255.0;
  gl_FragColor = vec4(col, 1.0);
}`;

export function createSea(canvas, opts = {}) {
  const fx = opts.fx;
  const gl = canvas.getContext('webgl', { antialias: false, alpha: false, premultipliedAlpha: false, powerPreference: 'high-performance' });
  if (!gl) return fallback(canvas, fx);
  const maxU = gl.getParameter(gl.MAX_FRAGMENT_UNIFORM_VECTORS) || 64;
  const N = Math.max(8, Math.min(32, maxU - 16));
  const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
  // everything the GPU holds. A lost context (a phone that slept, a driver reset) takes all of it, so
  // this runs again when the browser hands the context back
  let U, tex, lost = false;
  const setup = () => {
    const prog = gl.createProgram();
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS(N)));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error('link');
  gl.useProgram(prog);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, 'p');
  gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  U = Object.fromEntries(['uT', 'uHeat', 'uChop', 'uAspect', 'uHor', 'uSunX', 'uResY', 'uStorm', 'uDay', 'uRays', 'uIsle', 'uR', 'uTx'].map((k) => [k, gl.getUniformLocation(prog, k)]));
  tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
  };
  // a canvas that has held a gl context can't give a 2d one: the fallback gets a fresh copy of it
  try { setup(); } catch (e) { console.warn('sea: falling back', e?.message); const c2 = canvas.cloneNode(); canvas.replaceWith(c2); return fallback(c2, fx); }

  const still = reduced();
  const mobile = matchMedia('(max-width: 640px)').matches;
  const scale = opts.scale ?? (mobile ? 0.62 : 0.72);
  const src = new Float32Array(N * 4);
  let slot = 0;
  let W = 1, H = 1, cssW = 1, cssH = 1, hor = 0.42, sunX = opts.sunX ?? (mobile ? 0.86 : 0.74);
  let heat = 0, heatTo = 0, chop = 0, chopTo = 0, raf = 0, running = false, visible = true;
  // the weather the hero cycles through: rain, chop and tint, 0 (calm) to 1 (storm)
  const wx = { rain: 0, chop: 0, tint: 0, rays: 0 };
  const calmSpots = [];
  const t0 = performance.now();
  const now = () => (still ? 4.0 : (performance.now() - t0) / 1000);

  // the text mirrored in the water, drawn from the live DOM element
  const tc = document.createElement('canvas');
  const tx = tc.getContext('2d');
  let textDirty = true, blank = false;
  function paintText() {
    textDirty = false;
    // no mirrored text (or an invisible one): upload one empty texture after a resize, then nothing
    const none = !opts.reflect || opts.reflectAlpha === 0;
    if (none && blank) return;
    blank = none;
    const el = none ? null : opts.reflect();
    tx.clearRect(0, 0, tc.width, tc.height);
    if (el) {
      const c = canvas.getBoundingClientRect(), r = el.getBoundingClientRect(), cs = getComputedStyle(el);
      const k = tc.width / c.width;
      const size = parseFloat(cs.fontSize) * k;
      tx.font = `${cs.fontWeight} ${size}px ${cs.fontFamily}`;
      if ('letterSpacing' in tx) tx.letterSpacing = `${(parseFloat(cs.letterSpacing) || 0) * k}px`;
      tx.fillStyle = cs.color;
      tx.globalAlpha = opts.reflectAlpha ?? 1;
      tx.textBaseline = 'alphabetic';
      const m = tx.measureText(el.textContent);
      const fa = m.fontBoundingBoxAscent ?? size * 0.97, fd = m.fontBoundingBoxDescent ?? size * 0.24;
      const base = (r.top - c.top) * k + ((r.height * k) - (fa + fd)) / 2 + fa;
      tx.fillText(el.textContent, (r.left - c.left) * k, base);
    }
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, tc);
  }
  // the horizon sits just under the fee number, so the number floats on the line
  function place() {
    const c = canvas.getBoundingClientRect();
    const el = opts.horizonUnder?.();
    if (el) {
      const r = el.getBoundingClientRect(), cs = getComputedStyle(el);
      const size = parseFloat(cs.fontSize);
      tx.font = `${cs.fontWeight} ${size}px ${cs.fontFamily}`;
      const m = tx.measureText('0');
      const fa = m.fontBoundingBoxAscent ?? size * 0.97, fd = m.fontBoundingBoxDescent ?? size * 0.24;
      const base = r.top - c.top + (r.height - (fa + fd)) / 2 + fa;
      hor = 1 - (base + size * 0.05) / c.height;
    } else hor = opts.hor ?? 0.42;
    hor = Math.min(0.85, Math.max(0.15, hor));
    canvas.style.setProperty('--hor', `${((1 - hor) * 100).toFixed(2)}%`);
    canvas.parentElement?.style.setProperty('--hor', `${((1 - hor) * 100).toFixed(2)}%`);
  }
  function size() {
    const r = canvas.getBoundingClientRect();
    cssW = Math.max(1, r.width); cssH = Math.max(1, r.height);
    const dpr = Math.min(devicePixelRatio || 1, 2);
    W = Math.max(1, Math.round(cssW * dpr * scale)); H = Math.max(1, Math.round(cssH * dpr * scale));
    canvas.width = W; canvas.height = H;
    gl.viewport(0, 0, W, H);
    if (fx) { fx.width = Math.round(cssW * dpr); fx.height = Math.round(cssH * dpr); }
    tc.width = Math.max(2, W); tc.height = Math.max(2, H);
    place();
    textDirty = true; blank = false;
    draw();
  }

  // screen <-> water. fx01, fy01 are fractions of the canvas, y from the top.
  const aspect = () => cssW / cssH;
  function toWorld(fx01, fy01) {
    const vy = 1 - fy01;
    if (vy > hor - 0.004) return null;
    const z = (CAMH * F) / (hor - vy);
    return [((fx01 - 0.5) * aspect() * z) / F, z];
  }
  function toScreen(X, Y, Z) {
    const vx = 0.5 + (X * F) / (Z * aspect());
    const vy = hor + ((Y - CAMH) * F) / Z;
    return [vx * cssW, (1 - vy) * cssH];
  }
  function ripple(X, Z, amp, red = false) {
    // reuse the oldest slot
    src[slot * 4] = X; src[slot * 4 + 1] = Z; src[slot * 4 + 2] = now(); src[slot * 4 + 3] = red ? -amp : amp;
    slot = (slot + 1) % N;
  }

  // falling drops and spray, on the 2D canvas
  const ctx = fx?.getContext('2d');
  const drops = [], spray = [];
  function fall(X, Z, kind, size01, onLand) {
    if (still || !ctx) { ripple(X, Z, kind === 'panic' ? 1.6 : 0.35 + size01, kind !== 'buy'); onLand?.(); return; }
    const big = kind === 'panic';
    const topY = CAMH + ((1.08 - hor) * Z) / F;     // the top edge of the frame, above the spot
    const y0 = big ? topY : CAMH + ((Math.min(1.0, hor + 0.16 + size01 * 0.12) - hor) * Z) / F;
    drops.push({ X, Z, y: Math.max(0.3, y0), y0: Math.max(0.3, y0), t: 0, dur: big ? 0.75 : 0.42 + size01 * 0.2, kind, size01, onLand });
  }
  function land(d) {
    const big = d.kind === 'panic';
    ripple(d.X, d.Z, big ? 1.6 : 0.35 + d.size01 * 0.9, d.kind !== 'buy');
    if (big) { heatTo = Math.min(1, heatTo + 0.55); chopTo = Math.min(1, chopTo + 0.6); setTimeout(() => ripple(d.X, d.Z, 1.0, true), 260); }
    const n = big ? 70 : 6 + Math.round(d.size01 * 12);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, s = (big ? 0.6 + Math.random() * 1.4 : 0.15 + Math.random() * 0.35) * (0.6 + d.size01);
      spray.push({ X: d.X, Y: 0.01, Z: d.Z, vx: Math.cos(a) * s * 0.5, vy: (big ? 1.4 : 0.55) * (0.5 + Math.random()) * (0.6 + d.size01 * 0.6), vz: Math.sin(a) * s * 0.5, life: 1, kind: d.kind });
    }
    d.onLand?.();
  }
  const COL = { buy: [169, 203, 230], sell: [255, 140, 140], panic: [229, 72, 77] };
  // rain: streaks falling to a spot on the water, a small ring where each lands. Screen space, three
  // depth layers, one stroke per layer. A touch clears a calm spot in it for a moment.
  const RAIN_MAX = mobile ? 190 : 560;
  const rain = [], rings = [];
  const newDrop = (d, top) => {
    const hy = (1 - hor) * cssH;
    const u = Math.random();
    d.z = u < 0.55 ? 0 : u < 0.88 ? 1 : 2;                    // far, mid, near
    const k = [0.25, 0.55, 1][d.z];
    d.land = hy + 2 + (cssH - hy) * (k * 0.75 + Math.random() * 0.25) ** 1.6;
    d.x = Math.random() * (cssW + 80) - 20;
    d.len = [10, 20, 38][d.z] * (0.8 + Math.random() * 0.4);
    d.v = [520, 820, 1250][d.z] * (0.85 + Math.random() * 0.3);
    d.y = top ? -d.len - Math.random() * cssH * 0.3 : Math.random() * d.land;
    return d;
  };
  const calmed = (x, y, t) => { for (const c of calmSpots) { const a = 1 - (t - c.t) / 1.8; if (a > 0 && Math.hypot(x - c.x * cssW, y - c.y * cssH) < c.r * a) return true; } return false; };
  function drawRain(dt, statics = false) {
    const want = Math.round(RAIN_MAX * wx.rain);
    // new drops start anywhere on their way down, so rain thickens evenly instead of arriving from the top
    while (rain.length < want) rain.push(newDrop({}, false));
    if (rain.length > want) rain.length = Math.max(0, want);
    if (!rain.length && !rings.length) return;
    const t = now();
    for (let i = calmSpots.length - 1; i >= 0; i--) if (t - calmSpots[i].t > 1.8) calmSpots.splice(i, 1);
    const col = [205 + 30 * wx.tint, 215 - 35 * wx.tint, 228 - 40 * wx.tint];
    const wind = 0.16;
    const paths = [new Path2D(), new Path2D(), new Path2D()];
    for (const d of rain) {
      if (!statics) {
        d.y += d.v * dt;
        if (d.y >= d.land) {
          if (rings.length < 260 && !calmed(d.x, d.land, t)) rings.push({ x: d.x - wind * d.land, y: d.land, z: d.z, a: 0 });
          newDrop(d, true);
          continue;
        }
      }
      const x = d.x - wind * d.y;
      if (calmSpots.length && calmed(x, d.y, t)) continue;
      paths[d.z].moveTo(x + wind * d.len, d.y - d.len);
      paths[d.z].lineTo(x, d.y);
    }
    ctx.lineCap = 'round';
    [[0.26, 0.8], [0.42, 1.1], [0.6, 1.6]].forEach(([a, w], z) => {
      ctx.strokeStyle = `rgba(${col[0] | 0},${col[1] | 0},${col[2] | 0},${(a * Math.min(1, wx.rain * 1.6)).toFixed(3)})`;
      ctx.lineWidth = w; ctx.stroke(paths[z]);
    });
    if (statics) return;
    // the rings: ellipses, flattened by perspective, growing and fading in a third of a second
    const rp = [new Path2D(), new Path2D()];
    for (let i = rings.length - 1; i >= 0; i--) {
      const r = rings[i];
      r.a += dt / 0.36;
      if (r.a >= 1) { rings.splice(i, 1); continue; }
      const R = [3, 6, 11][r.z] * (0.3 + r.a);
      const p = rp[r.a < 0.5 ? 0 : 1];
      p.moveTo(r.x + R, r.y); p.ellipse(r.x, r.y, R, R * 0.28, 0, 0, Math.PI * 2);
    }
    ctx.lineWidth = 1;
    ctx.strokeStyle = `rgba(${col[0] | 0},${col[1] | 0},${col[2] | 0},${(0.32 * Math.min(1, wx.rain * 2)).toFixed(3)})`; ctx.stroke(rp[0]);
    ctx.strokeStyle = `rgba(${col[0] | 0},${col[1] | 0},${col[2] | 0},${(0.14 * Math.min(1, wx.rain * 2)).toFixed(3)})`; ctx.stroke(rp[1]);
  }
  function drawFx(dt) {
    if (!ctx) return;
    const dpr = fx.width / cssW;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);
    drawBirds();
    drawRain(dt);
    for (let i = drops.length - 1; i >= 0; i--) {
      const d = drops[i];
      d.t += dt / d.dur;
      if (d.t >= 1) { drops.splice(i, 1); land(d); continue; }
      const e = d.t * d.t;
      const y = d.y0 * (1 - e);
      const [sx, sy] = toScreen(d.X, y, d.Z);
      const [, sy2] = toScreen(d.X, d.y0 * (1 - Math.max(0, d.t - 0.08) ** 2), d.Z);
      const scale1 = Math.min(3, 4 / d.Z);
      const c = COL[d.kind];
      if (d.kind === 'panic') {
        const r = 9 * scale1 + 6;
        const g = ctx.createLinearGradient(sx, sy2 - 40, sx, sy);
        g.addColorStop(0, 'rgba(229,72,77,0)'); g.addColorStop(1, 'rgba(229,72,77,.55)');
        ctx.fillStyle = g; ctx.fillRect(sx - r * 0.6, sy2 - 60, r * 1.2, sy - sy2 + 60);
        ctx.beginPath(); ctx.arc(sx, sy, r, 0, Math.PI * 2);
        ctx.fillStyle = '#e5484d'; ctx.shadowColor = 'rgba(229,72,77,.9)'; ctx.shadowBlur = 30; ctx.fill(); ctx.shadowBlur = 0;
      } else {
        const r = (1.6 + d.size01 * 2.6) * scale1;
        ctx.strokeStyle = `rgba(${c[0]},${c[1]},${c[2]},.85)`; ctx.lineWidth = r * 0.9; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(sx, Math.min(sy - r * 3, sy2)); ctx.lineTo(sx, sy); ctx.stroke();
      }
    }
    for (let i = spray.length - 1; i >= 0; i--) {
      const p = spray[i];
      p.vy -= 3.2 * dt; p.X += p.vx * dt; p.Y += p.vy * dt; p.Z += p.vz * dt; p.life -= dt * 0.9;
      if (p.Y < 0 || p.life <= 0) { spray.splice(i, 1); continue; }
      const [sx, sy] = toScreen(p.X, p.Y, p.Z);
      const c = COL[p.kind];
      ctx.fillStyle = `rgba(${c[0]},${c[1]},${c[2]},${(p.life * 0.9).toFixed(2)})`;
      const r = Math.max(0.8, (p.kind === 'panic' ? 2.4 : 1.4) * Math.min(2.5, 4 / p.Z));
      ctx.fillRect(sx - r / 2, sy - r / 2, r, r);
    }
  }

  // calm is day: the brighter, the further from a storm
  const dayOf = () => Math.max(0, Math.min(1, 1 - Math.max(wx.tint, wx.rain * 0.9)));
  // a couple of birds gliding, by day
  const birds = [0.1, 0.43, 0.71].map((o, i) => ({ o, y: 0.32 + i * 0.09, s: 14 + i * 5, sz: 7 - i * 1.4 }));
  function drawBirds() {
    const a = dayOf();
    if (a < 0.05 || opts.birds === false) return;
    const t = now(), hy = (1 - hor) * cssH;
    ctx.strokeStyle = `rgba(28,52,74,${(0.55 * a).toFixed(3)})`; ctx.lineWidth = 1.6; ctx.lineCap = 'round';
    for (const b of birds) {
      const x = ((b.o * (cssW + 120) + t * b.s) % (cssW + 120)) - 60, y = hy * b.y + Math.sin(t * 0.6 + b.o * 9) * 6;
      const f = Math.sin(t * 5 + b.o * 20) * 0.35;
      ctx.beginPath(); ctx.moveTo(x - b.sz, y - b.sz * (0.35 + f)); ctx.quadraticCurveTo(x - b.sz * 0.4, y - b.sz * 0.5, x, y); ctx.quadraticCurveTo(x + b.sz * 0.4, y - b.sz * 0.5, x + b.sz, y - b.sz * (0.35 + f)); ctx.stroke();
    }
  }
  function draw() {
    if (lost) return;
    if (textDirty) paintText();
    gl.uniform1f(U.uT, now());
    gl.uniform1f(U.uHeat, Math.max(heat, wx.tint * 0.7));
    gl.uniform1f(U.uChop, Math.max(chop, wx.chop));
    gl.uniform1f(U.uStorm, wx.rain);
    gl.uniform1f(U.uDay, dayOf());
    gl.uniform1f(U.uRays, wx.rays || 0);
    gl.uniform1f(U.uIsle, opts.isle ?? (mobile ? 0.3 : 0.6));
    gl.uniform1f(U.uAspect, W / H);
    gl.uniform1f(U.uHor, hor);
    gl.uniform1f(U.uSunX, sunX);
    gl.uniform1f(U.uResY, H);
    gl.uniform4fv(U.uR, src);
    gl.uniform1i(U.uTx, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
  let last = performance.now(), held = false;
  function frame(t) {
    raf = 0;
    if (!running) return;
    const dt = Math.min(0.05, (t - last) / 1000); last = t;
    heat += (heatTo - heat) * 0.03;
    chop += (chopTo - chop) * 0.03;
    heatTo *= 0.9975; chopTo *= 0.998;
    draw();
    drawFx(dt);
    raf = requestAnimationFrame(frame);
  }
  function play() {
    running = visible && !held && !lost && !document.hidden && !still;
    if (running && !raf) { last = performance.now(); raf = requestAnimationFrame(frame); }
  }
  // while the context is gone the section wears a still sea drawn in css, with light ink (.sea-lost)
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault(); lost = true; running = false;
    ctx?.setTransform(1, 0, 0, 1, 0, 0); ctx?.clearRect(0, 0, fx.width, fx.height);
    canvas.parentElement?.classList.add('sea-lost');
  });
  canvas.addEventListener('webglcontextrestored', () => {
    try { setup(); } catch { return; } // the css sea stays
    lost = false;
    canvas.parentElement?.classList.remove('sea-lost');
    size(); play();
  });
  size();
  new ResizeObserver(() => size()).observe(canvas);
  if ('IntersectionObserver' in window) new IntersectionObserver((es) => { visible = es[0].isIntersecting; play(); }).observe(canvas);
  document.addEventListener('visibilitychange', play);
  document.fonts?.ready.then(() => { place(); textDirty = true; draw(); });
  play();

  return {
    gl: true,
    get horizon() { return 1 - hor; },
    // a trade: kind 'buy' | 'sell' | 'panic', at a spot on the screen (fractions, y from the top)
    drop(fx01, fy01, kind, size01 = 0.3, onLand) {
      const w = toWorld(fx01, fy01);
      if (!w) return false;
      fall(w[0], w[1], kind, size01, onLand);
      return true;
    },
    // where a drop at (fx01, fy01) will be on screen, for its label
    stir(fx01, fy01, amt = 1) { if (still) return; const w = toWorld(fx01, fy01); if (w) ripple(w[0], w[1], 0.22 * amt); },
    tap(fx01, fy01) { const w = toWorld(fx01, fy01); if (!w) return false; ripple(w[0], w[1], 0.7); return true; },
    mood(h) { heatTo = Math.max(heatTo * 0.98, h); chopTo = Math.max(chopTo * 0.99, h * 0.8); if (still) { heat = h; chop = h * 0.8; draw(); } },
    calm() { heatTo = 0; chopTo = 0; },
    text() { textDirty = true; if (still) draw(); },
    relayout() { place(); textDirty = true; if (still) draw(); },
    // pause the sea while something opaque covers it
    hold(on) { if (held === !!on) return; held = !!on; if (!held) draw(); play(); },
    get heat() { return heat; },
    // the hero's weather: rain, chop and tint, each 0 (calm) to 1 (storm)
    weather(w) {
      Object.assign(wx, w);
      if (still && ctx) { draw(); const dpr = fx.width / cssW; ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, cssW, cssH); rain.length = 0; drawRain(0, true); }
    },
    // a touch in the rain: the spot under it calms for a moment
    calmAt(fx01, fy01) { if (wx.rain < 0.05) return; calmSpots.push({ x: fx01, y: fy01, r: mobile ? 90 : 140, t: now() }); if (calmSpots.length > 8) calmSpots.shift(); },
  };
}

// no WebGL: the old top-down water, behind the same API
function fallback(canvas, fx) {
  if (fx) fx.hidden = true;
  const w = createWater(canvas, {});
  return {
    gl: false, horizon: 0.5,
    drop(fx01, fy01, kind, size01 = 0.3, onLand) { if (kind === 'panic') w.shock?.(fx01, fy01, 1); else w.ripple?.(fx01, fy01, size01); onLand?.(); return true; },
    stir(fx01, fy01, amt) { w.stir?.(fx01, fy01, amt); },
    tap(fx01, fy01) { w.ripple?.(fx01, fy01, 0.6); return true; },
    mood(h) { w.mood?.(h); }, calm() { w.calm?.(); }, text() {}, relayout() {}, hold() {}, weather(x) { w.mood?.(x.tint * 0.8); }, calmAt() {},
    get heat() { return w.heat ?? 0; },
  };
}
