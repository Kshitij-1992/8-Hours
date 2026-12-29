/* Effects: retouches skin only. Pure maths on pixel arrays, no page access.
   One "layer set" is prepared per person, then mixed with the slider values. */
const Effects = (() => {
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
  const step = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

  // Box blur with a running sum, edges clamped to the window that exists.
  function box(src, w, h, r) {
    r = Math.max(0, Math.round(r));
    if (!r) return Float32Array.from(src);
    const tmp = new Float32Array(src.length), out = new Float32Array(src.length);
    for (let y = 0; y < h; y++) {
      const o = y * w; let sum = 0, n = 0;
      for (let x = 0; x < Math.min(r, w); x++) { sum += src[o + x]; n++; }
      for (let x = 0; x < w; x++) {
        if (x + r < w) { sum += src[o + x + r]; n++; }
        if (x - r - 1 >= 0) { sum -= src[o + x - r - 1]; n--; }
        tmp[o + x] = sum / n;
      }
    }
    const col = new Float64Array(w); let n = 0;
    for (let y = 0; y < Math.min(r, h); y++) { n++; for (let x = 0, o = y * w; x < w; x++) col[x] += tmp[o + x]; }
    for (let y = 0; y < h; y++) {
      if (y + r < h) { n++; for (let x = 0, o = (y + r) * w; x < w; x++) col[x] += tmp[o + x]; }
      if (y - r - 1 >= 0) { n--; for (let x = 0, o = (y - r - 1) * w; x < w; x++) col[x] -= tmp[o + x]; }
      for (let x = 0, o = y * w; x < w; x++) out[o + x] = col[x] / n;
    }
    return out;
  }

  const luma = (r, g, b) => .299 * r + .587 * g + .114 * b;

  /* data: RGBA bytes of a tile. maps: skin/under/shine as 0..1 floats of the same size.
     faceW: width of the face in this tile's pixels. */
  function prepare(data, w, h, maps, faceW) {
    const n = w * h, r = faceW * .035, eps = .011;
    // Weights keep hair, lips and background out of the skin averages.
    const wt = new Float32Array(n);
    for (let i = 0; i < n; i++) wt[i] = maps.skin[i] + 1e-4;
    const wSum = box(wt, w, h, r), base = [], mid = [], orig = [];
    const fineR = faceW * .006;
    for (let c = 0; c < 3; c++) {
      const I = new Float32Array(n), a = new Float32Array(n), q = new Float32Array(n);
      for (let i = 0; i < n; i++) { const v = data[i * 4 + c] / 255; I[i] = v; a[i] = v * wt[i]; q[i] = v * v * wt[i]; }
      const m = box(a, w, h, r), v2 = box(q, w, h, r);
      // Guided filter: flat areas are smoothed, strong edges such as the nose are kept.
      for (let i = 0; i < n; i++) {
        const mean = m[i] / wSum[i], vr = Math.max(0, v2[i] / wSum[i] - mean * mean), k = vr / (vr + eps);
        a[i] = k * wt[i]; q[i] = (mean - k * mean) * wt[i];
      }
      const A = box(a, w, h, r), B = box(q, w, h, r), out = new Float32Array(n);
      for (let i = 0; i < n; i++) out[i] = (A[i] * I[i] + B[i]) / wSum[i];
      orig.push(I); base.push(out);
      if (fineR < .5) mid.push(I);
      else {
        const s = new Float32Array(n);
        for (let i = 0; i < n; i++) s[i] = I[i] * wt[i];
        const S = box(s, w, h, Math.max(1, fineR)), W = box(wt, w, h, Math.max(1, fineR));
        for (let i = 0; i < n; i++) S[i] /= W[i];
        mid.push(S);
      }
    }
    // Wide average, used to find folds that are darker than the skin around them.
    const wide = new Float32Array(n);
    for (let i = 0; i < n; i++) wide[i] = luma(base[0][i], base[1][i], base[2][i]) * wt[i];
    const R2 = faceW * .1, wideY = box(wide, w, h, R2), wideW = box(wt, w, h, R2);
    for (let i = 0; i < n; i++) wideY[i] /= wideW[i];
    return { w, h, orig, base, mid, wideY, maps };
  }

  /* s: {young, bright, glow: 0..1, fair: -1..1}. tone: the person's average skin colour, 0..1 RGB.
     Writes into out (RGBA bytes, same tile). Adds the change, so people who overlap do not clash. */
  function compose(L, s, tone, out, src, core) {
    if (!s.young && !s.bright && !s.glow && !s.fair) return;
    const { w, h, orig, base, mid, wideY, maps } = L;
    const x0 = core ? core.x0 : 0, y0 = core ? core.y0 : 0, x1 = core ? core.x1 : w, y1 = core ? core.y1 : h;
    const tY = luma(tone[0], tone[1], tone[2]), tCb = tone[2] - tY, tCr = tone[0] - tY;
    const yg = s.young, br = s.bright, gl = s.glow, fr = s.fair;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const i = y * w + x, m = maps.skin[i];
      if (m < .004) continue;
      const bY = luma(base[0][i], base[1][i], base[2][i]);
      const mY = luma(mid[0][i], mid[1][i], mid[2][i]);
      // Lines and spots are darker than the skin near them, so they fade more than highlights do.
      const keep = 1 - yg * (mY < bY ? .92 : .6), tex = 1 - yg * .3;
      let R = base[0][i] + keep * (mid[0][i] - base[0][i]) + tex * (orig[0][i] - mid[0][i]);
      let G = base[1][i] + keep * (mid[1][i] - base[1][i]) + tex * (orig[1][i] - mid[1][i]);
      let B = base[2][i] + keep * (mid[2][i] - base[2][i]) + tex * (orig[2][i] - mid[2][i]);
      let Y = luma(R, G, B), Cb = B - Y, Cr = R - Y;
      const before = Math.max(Y, .03);
      if (yg) {
        Y += yg * .4 * Math.max(0, wideY[i] - bY);
        const u = maps.under[i];
        if (u) {
          Y += yg * u * .6 * clamp(tY * .98 - bY, 0, .22);
          Cb += (tCb - Cb) * yg * u * .5; Cr += (tCr - Cr) * yg * u * .5;
        }
        Cb += (tCb - Cb) * yg * .15; Cr += (tCr - Cr) * yg * .15;
      }
      if (br) {
        const dark = 1 - step(.4, .9, bY);
        Y += br * (.14 * dark + .03) * 4 * Y * (1 - Y);
      }
      if (fr) {
        Y += fr * .19 * 4 * Y * (1 - Y);
      }
      // Colour grows along with brightness, so lighter skin stays warm rather than grey.
      const warm = Math.pow(clamp(Y / before, .4, 2), .7); Cb *= warm; Cr *= warm;
      R = Y + Cr; B = Y + Cb; G = (Y - .299 * R - .114 * B) / .587;
      if (gl) {
        const a = gl * (.06 + .34 * maps.shine[i]) * (.35 + .65 * bY);
        R += a * (1 - R) * 1; G += a * (1 - G) * .88; B += a * (1 - B) * .74;
      }
      const o = i * 4;
      out[o] = clamp(out[o] + (R * 255 - src[o]) * m, 0, 255);
      out[o + 1] = clamp(out[o + 1] + (G * 255 - src[o + 1]) * m, 0, 255);
      out[o + 2] = clamp(out[o + 2] + (B * 255 - src[o + 2]) * m, 0, 255);
    }
  }
  return { box, step, clamp, luma, prepare, compose };
})();
if (typeof module !== 'undefined') module.exports = Effects;
