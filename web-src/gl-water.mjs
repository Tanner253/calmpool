// the water, in WebGL. A small height field on the CPU (the two-buffer ripple rule) carries every
// trade, touch and shockwave; the GPU shades it at screen size with procedural swell, refraction
// of a caustic-lit seabed, a sky that follows the market's mood, fresnel and a sun highlight.
// Falls back to the 2D water (water.mjs) when WebGL is not there. Sleeps off screen and in hidden
// tabs; with reduced motion it draws one still frame.
import { reduced } from './ui.mjs';
import { createWater } from './water.mjs';

const VS = `attribute vec2 p; varying vec2 v; void main(){ v = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`;
const FS = `
precision mediump float;
varying vec2 v;
uniform sampler2D uH;
uniform vec2 uTexel;
uniform float uT, uHeat, uChop, uAspect, uDepth;
float hp(vec2 q, float t) {
  float c = 1.0 + uChop * 2.2;
  return 0.012 * sin(q.x * 6.0 + t * 0.7 + sin(q.y * 2.0 + t * 0.3) * 1.4)
       + 0.008 * sin(q.y * 9.0 - t * 0.9 + q.x * 1.5)
       + 0.006 * c * sin((q.x * 0.7 + q.y) * 15.0 + t * 1.6)
       + 0.004 * c * sin((q.x - q.y * 0.6) * 23.0 - t * 2.1)
       + 0.003 * uChop * sin((q.x * 1.3 + q.y * 0.4) * 41.0 + t * 3.7);
}
float caustic(vec2 q, float t) {
  // the tileable caustic pattern (after joltz0r): bright threads of light on the seabed
  vec2 p = mod(q * 6.28318, 6.28318) - 250.0;
  vec2 i = p;
  float c = 1.0, inten = 0.005;
  for (int n = 0; n < 4; n++) {
    float tt = t * (1.0 - (3.5 / float(n + 1)));
    i = p + vec2(cos(tt - i.x) + sin(tt + i.y), sin(tt - i.y) + cos(tt + i.x));
    c += 1.0 / length(vec2(p.x / (sin(i.x + tt) / inten), p.y / (cos(i.y + tt) / inten)));
  }
  c /= 4.0;
  c = 1.17 - pow(c, 1.4);
  return clamp(pow(abs(c), 8.0), 0.0, 1.0);
}
void main() {
  vec2 q = vec2(v.x * uAspect, v.y);
  float t = uT;
  // the ripples: slopes from the height field (stored as 0.5-centred slopes in r and g)
  vec4 hf = texture2D(uH, v);
  vec2 sim = (hf.rg - 0.5) * 2.0;
  float e = 0.0025;
  float h0 = hp(q, t);
  vec2 proc = vec2(hp(q + vec2(e, 0.0), t) - h0, hp(q + vec2(0.0, e), t) - h0) / e;
  vec3 n = normalize(vec3(-(sim * 1.6 + proc * 0.9), 1.0));
  // the seabed, seen through the surface
  vec2 r = q + n.xy * 0.06;
  vec3 deepTop = mix(vec3(0.055, 0.17, 0.26), vec3(0.20, 0.06, 0.08), uHeat * 0.85);
  vec3 deepBot = mix(vec3(0.012, 0.045, 0.075), vec3(0.07, 0.015, 0.025), uHeat * 0.85);
  vec3 col = mix(deepBot, deepTop, smoothstep(0.0, 1.0, v.y));
  float cs = caustic(r * 0.9 + vec2(0.0, t * 0.01), t * 0.35 + 23.0);
  vec3 cCol = mix(vec3(0.55, 0.78, 0.95), vec3(1.0, 0.42, 0.42), uHeat);
  col += cCol * cs * (0.42 - uDepth * 0.1);
  // the sky, reflected: calm blue, or a red storm
  float fres = pow(1.0 - clamp(n.z, 0.0, 1.0), 1.6) * 6.0;
  vec3 sky = mix(vec3(0.42, 0.62, 0.78), vec3(0.85, 0.22, 0.25), uHeat);
  col = mix(col, sky, clamp(fres, 0.0, 0.55));
  // the sun on the water
  vec3 L = normalize(vec3(-0.35, 0.55, 0.75));
  vec3 H = normalize(L + vec3(0.0, 0.0, 1.0));
  float spec = pow(max(dot(n, H), 0.0), 90.0);
  col += mix(vec3(0.85, 0.93, 1.0), vec3(1.0, 0.62, 0.6), uHeat) * spec * 1.25;
  // crests of the ripples catch a little light, red ones in a panic
  float crest = clamp(length(sim) * 0.9, 0.0, 1.0);
  col += mix(vec3(0.35, 0.55, 0.7), vec3(0.95, 0.25, 0.28), uHeat) * crest * 0.35;
  // a soft vignette
  vec2 d = v - 0.5;
  col *= 1.0 - dot(d, d) * 0.9;
  gl_FragColor = vec4(col, 1.0);
}`;

export function createGLWater(canvas, opts = {}) {
  const gl = canvas.getContext('webgl', { antialias: false, alpha: false, premultipliedAlpha: false, powerPreference: 'high-performance' });
  if (!gl) return createWater(canvas, opts);
  const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
  // everything the GPU holds: built again when a lost context comes back
  let U, lost = false;
  const setup = () => {
    const prog = gl.createProgram();
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error('link');
  gl.useProgram(prog);
  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, 'p');
  gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  U = Object.fromEntries(['uH', 'uTexel', 'uT', 'uHeat', 'uChop', 'uAspect', 'uDepth'].map((k) => [k, gl.getUniformLocation(prog, k)]));
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  };
  try { setup(); } catch { const c2 = canvas.cloneNode(); canvas.replaceWith(c2); return createWater(c2, opts); }

  const still = reduced();
  const scale = opts.scale ?? (matchMedia('(max-width: 640px)').matches ? 0.6 : 0.8);
  let cols = 0, rows = 0, a, b, px, W = 1, Hh = 1;
  let heat = 0, heatTo = 0, chop = 0, chopTo = 0, raf = 0, running = false, visible = true, t0 = performance.now();
  const depth = opts.depth ?? 0;

  function size() {
    const r = canvas.getBoundingClientRect();
    W = Math.max(1, Math.round(r.width * Math.min(devicePixelRatio || 1, 2) * scale));
    Hh = Math.max(1, Math.round(r.height * Math.min(devicePixelRatio || 1, 2) * scale));
    canvas.width = W; canvas.height = Hh;
    gl.viewport(0, 0, W, Hh);
    const c = Math.round(Math.max(64, Math.min(220, r.width / (opts.density || 6))));
    const rr = Math.round(Math.max(40, Math.min(220, (c * r.height) / Math.max(1, r.width))));
    if (c !== cols || rr !== rows) {
      cols = c; rows = rr;
      a = new Float32Array(cols * rows); b = new Float32Array(cols * rows);
      px = new Uint8Array(cols * rows * 4);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, cols, rows, 0, gl.RGBA, gl.UNSIGNED_BYTE, px);
    }
    draw(performance.now());
  }

  function step() {
    const damp = 0.984 - chop * 0.006;
    for (let y = 1; y < rows - 1; y++) {
      const o = y * cols;
      for (let x = 1; x < cols - 1; x++) {
        const i = o + x;
        let v = (a[i - 1] + a[i + 1] + a[i - cols] + a[i + cols]) * 0.5 - b[i];
        v *= damp;
        b[i] = v > 30 ? 30 : v < -30 ? -30 : v;
      }
    }
    const s = a; a = b; b = s;
  }
  function upload() {
    // slopes over two cells (blind to the one-cell checkerboard), flipped so row 0 is the bottom
    for (let y = 0; y < rows; y++) {
      const yy = rows - 1 - y;
      for (let x = 0; x < cols; x++) {
        const i = yy * cols + x;
        const l = x > 1 ? a[i - 2] : a[i], r = x < cols - 2 ? a[i + 2] : a[i];
        const u = yy > 1 ? a[i - 2 * cols] : a[i], d = yy < rows - 2 ? a[i + 2 * cols] : a[i];
        const j = (y * cols + x) * 4;
        let sx = (r - l) * 0.06, sy = (u - d) * 0.06;
        sx = sx > 1 ? 1 : sx < -1 ? -1 : sx; sy = sy > 1 ? 1 : sy < -1 ? -1 : sy;
        px[j] = 128 + sx * 127; px[j + 1] = 128 + sy * 127; px[j + 2] = 0; px[j + 3] = 255;
      }
    }
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, cols, rows, gl.RGBA, gl.UNSIGNED_BYTE, px);
  }
  function draw(now) {
    if (lost) return;
    upload();
    gl.uniform1i(U.uH, 0);
    gl.uniform2f(U.uTexel, 1 / cols, 1 / rows);
    gl.uniform1f(U.uT, still ? 3.0 : (now - t0) / 1000);
    gl.uniform1f(U.uHeat, heat);
    gl.uniform1f(U.uChop, chop);
    gl.uniform1f(U.uAspect, W / Hh);
    gl.uniform1f(U.uDepth, depth);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
  function frame(now) {
    raf = 0;
    if (!running) return;
    heat += (heatTo - heat) * 0.035;
    chop += (chopTo - chop) * 0.03;
    heatTo *= 0.9965; chopTo *= 0.998;
    if (chop > 0.08 && Math.random() < chop * 0.35) drop(Math.random(), Math.random(), 3 + chop * 5, 2.4 + chop * 1.5);
    step();
    draw(now);
    opts.onFrame?.(now, heat);
    raf = requestAnimationFrame(frame);
  }
  function play() {
    running = visible && !lost && !document.hidden && !still;
    if (running && !raf) raf = requestAnimationFrame(frame);
  }
  function drop(fx, fy, strength = 6, radius = 2.2) {
    if (!a) return;
    const cx = Math.round(fx * (cols - 1)), cy = Math.round(fy * (rows - 1));
    const R = Math.ceil(radius);
    for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) {
      const d = Math.hypot(x, y);
      if (d > radius) continue;
      const X = cx + x, Y = cy + y;
      if (X < 1 || Y < 1 || X >= cols - 1 || Y >= rows - 1) continue;
      a[Y * cols + X] += strength * (Math.cos((d / radius) * Math.PI) + 1) * 0.5;
    }
  }
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); lost = true; running = false; canvas.parentElement?.classList.add('sea-lost'); });
  canvas.addEventListener('webglcontextrestored', () => {
    try { setup(); } catch { return; } // the css water stays
    lost = false; cols = rows = 0; // a new texture: size() fills it again
    canvas.parentElement?.classList.remove('sea-lost');
    size(); play();
  });
  size();
  new ResizeObserver(() => size()).observe(canvas);
  if ('IntersectionObserver' in window) new IntersectionObserver((es) => { visible = es[0].isIntersecting; play(); }).observe(canvas);
  document.addEventListener('visibilitychange', play);
  play();

  return {
    gl: true,
    ripple(fx, fy, size01 = 0.3) { if (still) return; drop(fx, fy, 6 + size01 * 18, 2.6 + size01 * 4); },
    stir(fx, fy, amt = 1) { if (still) return; drop(fx, fy, 2.2 * amt, 2.2); },
    shock(fx = 0.5, fy = 0.5, power = 1) {
      heatTo = Math.min(1, heatTo + 0.6 * power); chopTo = Math.min(1, chopTo + 0.7 * power);
      if (still) { heat = heatTo; draw(performance.now()); return; }
      drop(fx, fy, 34 * power, 5 + 5 * power);
    },
    mood(h) { heatTo = Math.max(heatTo * 0.98, h); chopTo = Math.max(chopTo * 0.99, h * 0.8); if (still) { heat = h; chop = h * 0.8; draw(performance.now()); } },
    calm() { heatTo = 0; chopTo = 0; },
    get heat() { return heat; },
  };
}
