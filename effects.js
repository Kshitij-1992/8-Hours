/* Effects: retouches skin, then cleans the light of the whole photo. Pure maths on pixel arrays, no page access.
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
    const n = w * h, r = faceW * .035, eps = .008;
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
    // Slightly blurred brightness, used to sharpen eyes, brows and lips.
    const grey = new Float32Array(n);
    for (let i = 0; i < n; i++) grey[i] = luma(orig[0][i], orig[1][i], orig[2][i]);
    const soft = box(grey, w, h, Math.max(1, faceW * .008));
    return { w, h, orig, base, mid, wideY, soft, maps };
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
      const i = y * w + x, m = maps.skin[i], l = maps.light[i];
      if (l < .004) continue;
      const r0 = orig[0][i], g0 = orig[1][i], b0 = orig[2][i];
      let R = r0, G = g0, B = b0, bY = luma(r0, g0, b0);
      if (m > .004) {
        bY += (luma(base[0][i], base[1][i], base[2][i]) - bY) * m;
        const mY = luma(mid[0][i], mid[1][i], mid[2][i]);
        // Only the middle layer (blotches, lines) is evened out. Pores stay fully, which keeps skin real.
        const keep = 1 - yg * (mY < bY ? .8 : .45);
        R += m * (base[0][i] + keep * (mid[0][i] - base[0][i]) + (r0 - mid[0][i]) - r0);
        G += m * (base[1][i] + keep * (mid[1][i] - base[1][i]) + (g0 - mid[1][i]) - g0);
        B += m * (base[2][i] + keep * (mid[2][i] - base[2][i]) + (b0 - mid[2][i]) - b0);
      }
      let Y = luma(R, G, B), Cb = B - Y, Cr = R - Y;
      const before = Math.max(Y, .03);
      if (yg && m > .004) {
        Y += m * yg * .3 * clamp(wideY[i] - bY, 0, .15);
        const u = maps.under[i] * m;
        if (u) {
          Y += yg * u * .75 * clamp(tY * .96 - bY, 0, .2);
          Cb += (tCb - Cb) * yg * u * .4; Cr += (tCr - Cr) * yg * u * .4;
        }
        // Red patches move towards the person's own skin colour.
        const red = clamp((Cr - tCr) * 6, 0, 1) * yg * .35 * m;
        Cb += (tCb - Cb) * red; Cr += (tCr - Cr) * red;
      }
      const fe = maps.features[i];
      if (fe && yg) Y += fe * yg * .55 * (luma(r0, g0, b0) - L.soft[i]);
      if (br) Y += br * l * (.05 + .07 * (1 - step(.3, .8, bY))) * 4 * Y * (1 - Y);
      if (fr) Y += fr * l * .19 * 4 * Y * (1 - Y);
      if (gl) Y += gl * m * maps.shine[i] * .34 * bY * (1 - Y);
      // Colour follows brightness only part of the way: more would turn skin orange, less would turn it grey.
      const c = Math.pow(clamp(Y / before, .4, 2), .45); Cb *= c; Cr *= c;
      R = Y + Cr; B = Y + Cb; G = (Y - .299 * R - .114 * B) / .587;
      const o = i * 4;
      out[o] = clamp(out[o] + (R - r0) * 255, 0, 255);
      out[o + 1] = clamp(out[o + 1] + (G - g0) * 255, 0, 255);
      out[o + 2] = clamp(out[o + 2] + (B - b0) * 255, 0, 255);
    }
  }

  // ---------- Whole photo ----------
  /* Reads the photo once. whites: the colour of each person's eye whites, or null.
     They look much the same on everyone, so any strong tint belongs to the lamp and can be removed. */
  function readPhoto(data, whites) {
    const hist = new Uint32Array(256); let n = 0;
    for (let i = 0; i < data.length; i += 16) { hist[Math.round(luma(data[i], data[i + 1], data[i + 2]))]++; n++; }
    const at = q => { let c = 0; for (let i = 0; i < 256; i++) { c += hist[i]; if (c >= q * n) return i / 255; } return 1; };
    const w = whites.filter(Boolean), gain = [1, 1, 1];
    if (w.length) {
      const m = [0, 1, 2].map(k => w.reduce((a, v) => a + v[k], 0) / w.length);
      // In neutral light eye whites are slightly pink: about 1.2 red and 0.92 blue for each green.
      const red = 1.2 * m[1] / m[0], blue = .92 * m[1] / m[2], ease = (g, t) => Math.abs(g - 1) < t ? 1 : g - Math.sign(g - 1) * t;
      gain[0] = clamp(ease(red, .05), .76, 1); gain[2] = clamp(ease(blue, .05), 1, 1.7);
    }
    return { low: at(.005), high: at(.995), middle: at(.5), gain };
  }
  // Clean light: neutral colour, true blacks and whites, and a lift for dim photos.
  function photoTable(p, s) {
    const gain = p.gain.map(g => 1 + (g - 1) * Math.min(1, s * 1.25)), k = 1 / luma(gain[0], gain[1], gain[2]);
    const lo = Math.min(p.low, .1) * .75 * s, hi = 1 - (1 - Math.max(p.high, .72)) * .8 * s;
    const gamma = 1 - s * (1 - clamp(Math.log(.4) / Math.log(clamp(p.middle, .06, .4)), .72, 1));
    return gain.map(g => { const t = new Uint8ClampedArray(256); for (let i = 0; i < 256; i++) {
      let v = clamp((i / 255 * (s ? g * k : 1) - lo) / (hi - lo), 0, 1) ** gamma;
      v += s * .1 * (v * v * (3 - 2 * v) - v); t[i] = v * 255;
    } return t; });
  }
  function applyTable(data, t) { for (let i = 0; i < data.length; i += 4) { data[i] = t[0][data[i]]; data[i + 1] = t[1][data[i + 1]]; data[i + 2] = t[2][data[i + 2]]; } }
  return { box, step, clamp, luma, prepare, compose, readPhoto, photoTable, applyTable };
})();
if (typeof module !== 'undefined') module.exports = Effects;
