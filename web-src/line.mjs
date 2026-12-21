// the waterline as a string: a row of points that hits push down and that rings out and settles.
// Fixed 120 Hz steps, so it moves the same at any frame rate. Units are css pixels and seconds.
export function waveLine() {
  let N = 2, dx = 1, d = new Float32Array(2), v = new Float32Array(2), acc = 0;
  const H = 1 / 120, T = 2500, K = 10;
  const api = {
    resize(W) {
      const n = Math.max(48, Math.min(280, Math.round(W / 6)));
      if (n !== N) { N = n; d = new Float32Array(N); v = new Float32Array(N); }
      dx = W / (N - 1);
    },
    // a hit at x: a downward kick, spread over a few points
    hit(x, amp, spread = 3) {
      const k = Math.round(x / dx);
      for (let j = -spread; j <= spread; j++) {
        const i = k + j;
        if (i > 0 && i < N - 1) v[i] += amp * Math.exp(-(j * j) / (spread * spread * 0.5));
      }
    },
    // a shudder along the whole line
    shake(amp, t) {
      for (let i = 1; i < N - 1; i++) v[i] += amp * Math.sin(i * 0.55 + t * 47) * Math.sin(i * 0.13 + t * 9);
    },
    step(dt, damp, lim = 30) {
      acc += Math.min(dt, 0.1);
      while (acc >= H) {
        acc -= H;
        for (let i = 1; i < N - 1; i++) {
          v[i] += (T * (d[i - 1] + d[i + 1] - 2 * d[i]) - K * d[i]) * H;
          v[i] *= 1 - damp * H;
        }
        for (let i = 1; i < N - 1; i++) {
          const y = d[i] + v[i] * H;
          d[i] = y > lim ? lim : y < -lim ? -lim : y;
        }
      }
    },
    y(x) {
      const f = Math.max(0, Math.min(N - 1.001, x / dx)), i = Math.floor(f), t = f - i;
      return d[i] * (1 - t) + d[i + 1] * t;
    },
    // the line through the points, smoothed through midpoints. swell(x) adds a gentle offset.
    trace(ctx, y0, swell) {
      const Y = (i) => y0 + d[i] + (swell ? swell(i * dx) : 0);
      ctx.moveTo(0, Y(0));
      for (let i = 1; i < N - 1; i++) {
        const xm = (i + 0.5) * dx, ym = (Y(i) + Y(i + 1)) / 2;
        ctx.quadraticCurveTo(i * dx, Y(i), xm, ym);
      }
      ctx.lineTo((N - 1) * dx, Y(N - 1));
    },
    calm() { d.fill(0); v.fill(0); },
    points() { return { n: N, dx, d }; },
  };
  return api;
}
