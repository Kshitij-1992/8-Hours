/* Mask: finds faces, then works out which pixels are skin and whose skin it is.
   Everything runs on this device. */
const Mask = (() => {
  const { box, step, clamp } = Effects;

  // Point numbers from the MediaPipe face map.
  const OVAL = [10,338,297,332,284,251,389,356,454,323,361,288,397,365,379,378,400,377,152,148,176,149,150,136,172,58,132,93,234,127,162,21,54,103,67,109];
  const EYES = [[33,246,161,160,159,158,157,173,133,155,154,153,145,144,163,7],[263,466,388,387,386,385,384,398,362,382,381,380,374,373,390,249]];
  const BROWS = [[70,63,105,66,107,55,65,52,53,46],[300,293,334,296,336,285,295,282,283,276]];
  const LIPS = [61,185,40,39,37,0,267,269,270,409,291,375,321,405,314,17,84,181,91,146];
  const UNDER = [[25,110,24,23,22,26,112,128,121,120,119,118,117,111],[255,339,254,253,252,256,341,357,350,349,348,347,346,340]];
  const CHEEKS = [[116,117,118,100,142,203,206,207,187,123],[345,346,347,329,371,423,426,427,411,352]];
  const SHINE_CHEEKS = [[116,111,117,118,101,50,123],[345,340,346,347,330,280,352]];
  const FOREHEAD = [109,10,338,337,9,108], NOSE = [168,197,195,5,4,45,275,4,5,195,197];

  // ---------- The two models ----------
  let face = null, person = null, loading = null, faceHits = [], personMask = null;
  function script(src) {
    return new Promise((ok, no) => {
      const s = document.createElement('script');
      s.src = src; s.onload = ok; s.onerror = () => no(new Error('Could not load ' + src));
      document.head.append(s);
    });
  }
  function load() {
    return loading ||= (async () => {
      const at = dir => ({ locateFile: f => new URL('lib/' + dir + '/' + f, document.baseURI).href });
      await script('lib/face/face_mesh.js');
      face = new FaceMesh(at('face'));
      face.setOptions({ maxNumFaces: 8, refineLandmarks: false, minDetectionConfidence: .5, selfieMode: false });
      face.onResults(r => { faceHits = r.multiFaceLandmarks || []; });
      await face.initialize();
      // The person outline keeps walls and furniture out. The app still works without it.
      try {
        await script('lib/person/selfie_segmentation.js');
        person = new SelfieSegmentation(at('person'));
        person.setOptions({ modelSelection: 0, selfieMode: false });
        person.onResults(r => { personMask = r.segmentationMask; });
        await person.initialize();
      } catch (e) { console.warn('Person outline unavailable', e); person = null; }
    })().catch(e => { loading = null; throw e; });
  }

  const pad = document.createElement('canvas');
  // Looks for faces in one part of the picture. A part may reach past the edges.
  async function look(cv, x, y, w, h) {
    const s = 640 / Math.max(w, h);
    pad.width = Math.round(w * s); pad.height = Math.round(h * s);
    const c = pad.getContext('2d');
    c.fillStyle = '#777'; c.fillRect(0, 0, pad.width, pad.height);
    c.drawImage(cv, -x * s, -y * s, cv.width * s, cv.height * s);
    face.reset(); faceHits = [];
    await face.send({ image: pad });
    return faceHits.map(pts => {
      const p = pts.map(q => [x + q.x * w, y + q.y * h]);
      const xs = p.map(q => q[0]), ys = p.map(q => q[1]);
      const b = { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
      const width = Math.hypot(p[454][0] - p[234][0], p[454][1] - p[234][1]);
      const height = Math.hypot(p[152][0] - p[10][0], p[152][1] - p[10][1]);
      return { p, b, w: Math.max(width, height * .6), cx: (b.x0 + b.x1) / 2, cy: (b.y0 + b.y1) / 2, ratio: width / height };
    });
  }
  async function findFaces(cv) {
    const W = cv.width, H = cv.height, found = [];
    const add = list => { for (const f of list) {
      const inside = f.cx > 0 && f.cx < W && f.cy > 0 && f.cy < H;
      if (!inside || f.w < 22 || f.ratio < .25 || f.ratio > 1.5) continue;
      if (found.some(g => Math.hypot(g.cx - f.cx, g.cy - f.cy) < .55 * Math.max(g.w, f.w))) continue;
      found.push(f);
    } };
    add(await look(cv, 0, 0, W, H));
    // A face that fills the frame is easier to spot with space around it.
    if (!found.length) add(await look(cv, -W * .35, -H * .35, W * 1.7, H * 1.7));
    // Smaller faces, as in group photos, show up when parts of the picture are enlarged.
    const biggest = Math.max(0, ...found.map(f => f.w)) / Math.min(W, H);
    if (biggest < .34) {
      const t = Math.min(W, H) * .6, nx = Math.max(2, Math.ceil(W / t * 1.35)), ny = Math.max(2, Math.ceil(H / t * 1.35));
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++)
        add(await look(cv, (W - t) * i / (nx - 1), (H - t) * j / (ny - 1), t, t));
    }
    // Second, closer look at each face so the outline sits accurately.
    const out = [], far = (a, b) => Math.hypot(a.cx - b.cx, a.cy - b.cy);
    for (const f of found.slice(0, 12)) {
      const s = f.w * 2.6, near = await look(cv, f.cx - s / 2, f.cy - s / 2, s, s);
      const best = near.sort((a, b) => far(a, f) - far(b, f))[0];
      out.push(best && far(best, f) < f.w * .4 ? best : f);
    }
    return out.sort((a, b) => a.cx - b.cx);
  }

  // ---------- Skin ----------
  const draw = document.createElement('canvas');
  function shape(w, h, polys, grow) {
    draw.width = w; draw.height = h;
    const c = draw.getContext('2d', { willReadFrequently: true });
    c.fillStyle = c.strokeStyle = '#fff'; c.lineJoin = 'round'; c.lineWidth = grow || 0;
    for (const p of polys) {
      c.beginPath(); p.forEach((q, i) => i ? c.lineTo(q[0], q[1]) : c.moveTo(q[0], q[1])); c.closePath(); c.fill();
      if (grow) c.stroke();
    }
    const d = c.getImageData(0, 0, w, h).data, out = new Float32Array(w * h);
    for (let i = 0; i < out.length; i++) out[i] = d[i * 4 + 3] / 255;
    return out;
  }
  const soften = (a, w, h, r) => box(box(a, w, h, r), w, h, r);
  const pick = (f, ids) => ids.map(i => f.p[i]);

  // Learns this person's skin colour from the cheeks and forehead, ignoring shine, stubble and shadow.
  function skinModel(px, W, H, f) {
    const x0 = Math.max(0, f.b.x0 | 0), y0 = Math.max(0, f.b.y0 | 0);
    const w = Math.min(W, Math.ceil(f.b.x1)) - x0, h = Math.min(H, Math.ceil(f.b.y1)) - y0;
    if (w < 4 || h < 4) return null;
    const local = ids => pick(f, ids).map(q => [q[0] - x0, q[1] - y0]);
    const zone = shape(w, h, [...CHEEKS.map(local), local(FOREHEAD), local(NOSE)]);
    const s = [], skip = Math.max(1, Math.round(Math.sqrt(w * h / 40000)));
    for (let y = 0; y < h; y += skip) for (let x = 0; x < w; x += skip) if (zone[y * w + x] > .5) {
      const o = ((y + y0) * W + x + x0) * 4, r = px[o] / 255, g = px[o + 1] / 255, b = px[o + 2] / 255, Y = Effects.luma(r, g, b);
      s.push([Y, b - Y, r - Y]);
    }
    if (s.length < 20) return null;
    const stat = a => {
      const m = [0, 0, 0]; for (const v of a) for (let k = 0; k < 3; k++) m[k] += v[k] / a.length;
      let bb = 0, rr = 0, br = 0, yy = 0;
      for (const v of a) { const y = v[0] - m[0], b = v[1] - m[1], r = v[2] - m[2]; yy += y * y; bb += b * b; rr += r * r; br += b * r; }
      const n = a.length; return { m, yy: yy / n, bb: bb / n + 1.6e-4, rr: rr / n + 1.6e-4, br: br / n };
    };
    let t = stat(s);
    const dist = v => { const b = v[1] - t.m[1], r = v[2] - t.m[2], D = t.bb * t.rr - t.br * t.br; return (t.rr * b * b - 2 * t.br * b * r + t.bb * r * r) / D; };
    for (let k = 0; k < 2; k++) {
      const keep = s.filter(v => dist(v) < 5 && Math.abs(v[0] - t.m[0]) < 2.2 * Math.sqrt(t.yy) + .03);
      if (keep.length > 20) t = stat(keep);
    }
    const D = t.bb * t.rr - t.br * t.br, Y = t.m[0], tone = [t.m[2] + Y, 0, t.m[1] + Y];
    tone[1] = (Y - .299 * tone[0] - .114 * tone[2]) / .587;
    return { Y, mb: t.m[1], mr: t.m[2], a: t.rr / D, b: -2 * t.br / D, c: t.bb / D, tone };
  }

  // The white of the eye looks much the same on everyone, so its tint shows the colour of the lamp.
  function eyeWhite(px, W, H, f) {
    const all = [];
    for (const ids of EYES) {
      const q = pick(f, ids), xs = q.map(a => a[0]), ys = q.map(a => a[1]), x0 = Math.floor(Math.min(...xs)), y0 = Math.floor(Math.min(...ys));
      const w = Math.ceil(Math.max(...xs)) - x0, h = Math.ceil(Math.max(...ys)) - y0;
      if (w < 14 || h < 5 || x0 < 0 || y0 < 0 || x0 + w > W || y0 + h > H) continue;
      const z = shape(w, h, [q.map(a => [a[0] - x0, a[1] - y0])]), v = [];
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (z[y * w + x] > .9) { const o = ((y + y0) * W + x + x0) * 4; v.push([Effects.luma(px[o], px[o + 1], px[o + 2]), px[o], px[o + 1], px[o + 2]]); }
      v.sort((a, b) => a[0] - b[0]); all.push(...v.slice(v.length * .68 | 0, v.length * .93 | 0));
    }
    if (all.length < 24) return null;
    const m = [1, 2, 3].map(k => all.reduce((a, v) => a + v[k], 0) / all.length / 255);
    return Math.max(...m) > .16 && Math.max(...m) < .97 ? m : null;
  }

  async function personOutline(cv) {
    if (!person) return null;
    try {
      personMask = null; person.reset(); await person.send({ image: cv });
      if (!personMask) return null;
      draw.width = cv.width; draw.height = cv.height;
      const c = draw.getContext('2d', { willReadFrequently: true });
      c.drawImage(personMask, 0, 0, cv.width, cv.height);
      const d = c.getImageData(0, 0, cv.width, cv.height).data, out = new Float32Array(cv.width * cv.height);
      let alpha = false; for (let i = 3; i < d.length; i += 4000) if (d[i] < 250) { alpha = true; break; }
      for (let i = 0; i < out.length; i++) out[i] = d[i * 4 + (alpha ? 3 : 0)] / 255;
      return out;
    } catch (e) { console.warn('Person outline failed', e); return null; }
  }

  // Keeps skin that joins the face (neck, ears), plus separate patches such as hands.
  function connected(oval, v, w, h, f, trusted, cx, cy) {
    const lab = new Uint8Array(w * h), out = new Float32Array(w * h), q = new Int32Array(w * h), F = f.w * f.w;
    for (let s = 0; s < lab.length; s++) {
      if (lab[s] || v[s] < .5) continue;
      const near = Math.hypot(s % w - cx, (s / w | 0) - cy) < f.w * .95; // a patch cut off by a line or a strand of hair
      let a = 0, b = 0, touch = 0; q[b++] = s; lab[s] = 1;
      while (a < b) {
        const i = q[a++], x = i % w; if (oval[i] > .5) touch++;
        if (x && !lab[i - 1] && v[i - 1] >= .2) { lab[i - 1] = 1; q[b++] = i - 1; }
        if (x < w - 1 && !lab[i + 1] && v[i + 1] >= .2) { lab[i + 1] = 1; q[b++] = i + 1; }
        if (i >= w && !lab[i - w] && v[i - w] >= .2) { lab[i - w] = 1; q[b++] = i - w; }
        if (i + w < lab.length && !lab[i + w] && v[i + w] >= .2) { lab[i + w] = 1; q[b++] = i + w; }
      }
      if (touch > .02 * F || (trusted && b > (near ? .0008 : .008) * F)) for (let k = 0; k < b; k++) out[q[k]] = v[q[k]];
    }
    return out;
  }

  // Fills small islands inside the skin (a shadow, a mole, noise) unless they are clearly something else.
  function fillGaps(m, far, w, h, limit) {
    const lab = new Uint8Array(w * h), q = new Int32Array(w * h);
    for (let s = 0; s < lab.length; s++) {
      if (lab[s] || m[s] >= .5) continue;
      let a = 0, b = 0, edge = false, sum = 0; q[b++] = s; lab[s] = 1;
      while (a < b) {
        const i = q[a++], x = i % w; sum += Math.min(far[i], 120);
        if (!x || x === w - 1 || i < w || i + w >= lab.length) { edge = true; continue; }
        for (const j of [i - 1, i + 1, i - w, i + w]) if (!lab[j] && m[j] < .5) { lab[j] = 1; q[b++] = j; }
      }
      if (!edge && b < limit && sum / b < 60) for (let k = 0; k < b; k++) m[q[k]] = Math.max(m[q[k]], .9);
    }
  }

  /* Returns one entry per person: position, outline, average tone, and cropped byte maps. */
  async function analyse(cv) {
    await load();
    const W = cv.width, H = cv.height, faces = await findFaces(cv);
    if (!faces.length) return [];
    const px = cv.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data;
    const seg = await personOutline(cv);
    const good = faces.filter(f => f.model = skinModel(px, W, H, f));

    for (const f of good) {
      const reach = f.w * 5, X0 = Math.max(0, (f.cx - reach) | 0), Y0 = Math.max(0, (f.cy - f.w * 1.6) | 0);
      const X1 = Math.min(W, Math.ceil(f.cx + reach)), Y1 = Math.min(H, Math.ceil(f.cy + f.w * 7)), w = X1 - X0, h = Y1 - Y0;
      const local = ids => pick(f, ids).map(q => [q[0] - X0, q[1] - Y0]);
      const oval = shape(w, h, [local(OVAL)], f.w * .02), M = f.model;
      let segHere = 0, area = 0;
      if (seg) for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) if (oval[y * w + x] > .5) { area++; segHere += seg[(y + Y0) * W + x + X0]; }
      const useSeg = !!seg && segHere / Math.max(1, area) > .55;

      // Colours are read from a slightly blurred copy, so grain in dim photos does not make holes.
      const seen = [0, 1, 2].map(c => { const a = new Float32Array(w * h); for (let y = 0; y < h; y++) for (let x = 0, o = ((y + Y0) * W + X0) * 4 + c; x < w; x++, o += 4) a[y * w + x] = px[o] / 255; return box(a, w, h, f.w * .009); });
      const inner = new Float32Array(w * h), far = new Float32Array(w * h), outer = new Float32Array(w * h), bright = new Float32Array(w * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = y * w + x, gi = (y + Y0) * W + x + X0;
        // Each pixel belongs to the closest person, measured in face widths.
        const mine = ((x + X0 - f.cx) ** 2 + (y + Y0 - f.cy) ** 2) / f.w ** 2;
        let other = false;
        for (const g of good) if (g !== f && ((x + X0 - g.cx) ** 2 + (y + Y0 - g.cy) ** 2) / g.w ** 2 < mine) { other = true; break; }
        if (other) continue;
        const r = seen[0][i], g = seen[1][i], b = seen[2][i], Y = Effects.luma(r, g, b);
        // Colour differences shrink in shadow, so compare them at the same brightness.
        bright[i] = Y / M.Y;
        const k = clamp(M.Y / Math.max(Y, .02), .7, 3.2), db = (b - Y) * k - M.mb, dr = (r - Y) * k - M.mr;
        const d = M.a * db * db + M.b * db * dr + M.c * dr * dr;
        far[i] = d + (Y < .3 * M.Y ? 99 : 0) + (useSeg && seg[gi] < .5 ? 99 : 0);
        if (oval[i] > .02) inner[i] = oval[i] * (1 - step(16, 40, d));
        // Real skin turns warmer and redder in shadow, so allow more change close to the face (forehead, neck).
        const near = 1 - step(1.3, 2.4, Math.sqrt(mine)), rich = ((b - Y) * k * M.mb + (r - Y) * k * M.mr) / (M.mb * M.mb + M.mr * M.mr); // below 1 is greyer than this skin, such as cloth
        const limit = 6 + 22 * near * step(.95, 1.2, rich) * (1 - step(1.6, 1.95, rich));
        let v = (1 - step(limit, limit + 13, d)) * step(.2, .36, Y / M.Y) * (1 - step(0, .16, Y - Math.max(1.35 * M.Y, M.Y + .22)));
        if (useSeg) v *= step(.35, .75, seg[gi]);
        outer[i] = v;
      }
      const joined = connected(oval, box(outer, w, h, f.w * .01), w, h, f, useSeg, f.cx - X0, f.cy - Y0);
      fillGaps(joined, far, w, h, .02 * f.w * f.w);
      // Close pinholes left by lines, moles and shine, then cut out the features.
      const inS = soften(inner, w, h, f.w * .018), outS = soften(joined, w, h, f.w * .012);
      // Deep shadow fades out gradually, so no line shows where it begins.
      const lit = soften(bright, w, h, f.w * .02);
      const holes = soften(shape(w, h, [...EYES.map(local), local(LIPS)], f.w * .035), w, h, f.w * .008);
      const brow = soften(shape(w, h, BROWS.map(local), f.w * .015), w, h, f.w * .012);
      const under = soften(shape(w, h, UNDER.map(local)), w, h, f.w * .025);
      const shine = soften(shape(w, h, [...SHINE_CHEEKS.map(local), local(FOREHEAD)]), w, h, f.w * .06);
      const nose = soften(shape(w, h, [local(NOSE)], f.w * .03), w, h, f.w * .02);
      const sk = new Uint8Array(w * h), un = new Uint8Array(w * h), sh = new Uint8Array(w * h), li = new Uint8Array(w * h), fe = new Uint8Array(w * h);
      const face = soften(oval, w, h, f.w * .02);
      let bx0 = w, bx1 = 0, by0 = h, by1 = 0;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const v = Math.max(step(.3, .75, inS[i]) * step(.1, .42, lit[i]), step(.12, .8, outS[i]) * step(.1, .4, lit[i])) * (1 - holes[i]) * (1 - .85 * brow[i]);
        if (v > .01) { sk[i] = v * 255; if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; if (y < by0) by0 = y; if (y > by1) by1 = y; }
        // Light falls on the whole face, lips and eyes included, or they look dark against brighter skin.
        fe[i] = Math.min(1, holes[i] + brow[i]) * face[i] * 255; li[i] = Math.max(v * 255, fe[i]);
        un[i] = under[i] * 255; sh[i] = Math.min(1, shine[i] * 1.1 + nose[i] * .8) * 255;
      }
      const cw = Math.max(1, bx1 - bx0 + 1), ch = Math.max(1, by1 - by0 + 1);
      const crop = a => { const o = new Uint8Array(cw * ch); for (let y = 0; y < ch; y++) o.set(a.subarray((y + by0) * w + bx0, (y + by0) * w + bx0 + cw), y * cw); return o; };
      f.maps = { x: X0 + bx0, y: Y0 + by0, w: cw, h: ch, skin: crop(sk), under: crop(un), shine: crop(sh), light: crop(li), features: crop(fe) };
      f.outline = pick(f, OVAL); f.tone = M.tone; f.white = eyeWhite(px, W, H, f); delete f.p;
    }
    return good;
  }
  return { load, analyse };
})();
