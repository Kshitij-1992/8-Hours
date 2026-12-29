/* App: opens a photo, shows the edit, and saves a full-size copy. */
{
  const $ = id => document.getElementById(id), root = $('edit');
  const START = { young: 60, bright: 50, glow: 35, fair: 10, clean: 70 };
  const NAMES = { young: 'Younger', bright: 'Brighter', glow: 'Glow', fair: 'Fairer', clean: 'Clean light' };
  const MAX_FULL = 12e6, MAX_VIEW = 1280;
  let photo = null, people = [], layers = [], values = { ...START }, hours = 8, original = null, light = null, base = 'photo', ticket = 0, blobUrl = null, finished = null;
  const view = $('view'), ctx = view.getContext('2d', { willReadFrequently: true });
  const pause = () => new Promise(r => requestAnimationFrame(() => setTimeout(r)));
  const canvas = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
  const drop = c => { if (c) c.width = c.height = 0; };

  // ---------- Sliders ----------
  $('sliders').innerHTML = Object.keys(START).map(k =>
    `<label for="s-${k}">${NAMES[k]}</label><input type="range" id="s-${k}" min="${k === 'fair' ? -100 : 0}" max="100" value="${START[k]}"><output id="o-${k}" for="s-${k}">${START[k]}</output>`).join('');
  function showValues() {
    $('strength').value = hours; $('strengthOut').textContent = hours; $('strength').style.setProperty('--b', hours / 8 * 100 + '%');
    $('strength').setAttribute('aria-valuetext', hours + (hours === 1 ? ' hour' : ' hours'));
    for (const k in values) {
      const el = $('s-' + k), lo = +el.min, at = v => (v - lo) / (100 - lo) * 100, a = at(Math.min(0, values[k])), b = at(Math.max(0, values[k]));
      el.value = values[k]; $('o-' + k).textContent = values[k];
      el.style.setProperty('--a', a + '%'); el.style.setProperty('--b', b + '%');
    }
  }
  $('sliders').addEventListener('input', e => { values[e.target.id.slice(2)] = +e.target.value; showValues(); redraw(); });
  $('strength').addEventListener('input', e => { hours = +e.target.value; showValues(); redraw(); });
  $('reset').onclick = () => { values = { ...START }; hours = 8; showValues(); redraw(); };
  showValues();
  // The hours scale all four effects together: 0 is the original photo, 8 is the full effect.
  const strengths = () => { const k = hours / 800; return { young: values.young * k, bright: values.bright * k, glow: values.glow * k, fair: values.fair * k, clean: values.clean * k }; };

  // ---------- Opening ----------
  function busy(text) { root.classList.toggle('busy', !!text); if (text) $('busyText').textContent = text; }
  function hint(text) { $('hint').textContent = text; }

  $('file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) open(f); };
  $('back').onclick = () => { ticket++; closePhoto(); document.body.dataset.screen = 'start'; $('startNote').textContent = 'Photos are edited on this device and never uploaded.'; };
  function closePhoto() { drop(photo); photo = null; people = []; layers = []; original = null; root.classList.remove('applied', 'comparing'); $('marks').replaceChildren(); $('save').disabled = true; busy(''); }

  async function open(file) {
    const me = ++ticket; closePhoto();
    document.body.dataset.screen = 'edit'; drop(view); hint(''); $('apply').disabled = true; busy('Opening photo');
    const url = URL.createObjectURL(file), img = new Image();
    try { img.src = url; await img.decode(); }
    catch { URL.revokeObjectURL(url); if (me !== ticket) return; $('back').click(); $('startNote').textContent = 'That file could not be opened as a photo. Please try another one.'; return; }
    if (me !== ticket) { URL.revokeObjectURL(url); return; }
    const W = img.naturalWidth, H = img.naturalHeight, k = Math.min(1, Math.sqrt(MAX_FULL / (W * H)));
    photo = canvas(Math.max(1, Math.round(W * k)), Math.max(1, Math.round(H * k)));
    const p = photo.getContext('2d'); p.fillStyle = '#fff'; p.fillRect(0, 0, photo.width, photo.height); p.drawImage(img, 0, 0, photo.width, photo.height);
    URL.revokeObjectURL(url); base = (file.name || 'photo').replace(/\.[^.]*$/, '').replace(/[^\p{L}\p{N} ._-]/gu, '') || 'photo';
    const v = Math.min(1, MAX_VIEW / Math.max(photo.width, photo.height));
    view.width = Math.max(1, Math.round(photo.width * v)); view.height = Math.max(1, Math.round(photo.height * v));
    ctx.imageSmoothingQuality = 'high'; ctx.drawImage(photo, 0, 0, view.width, view.height);
    original = ctx.getImageData(0, 0, view.width, view.height); fit();
    busy('Finding faces'); await pause();
    let found;
    try { found = await Mask.analyse(view); }
    catch (e) { console.error(e); if (me === ticket) { busy(''); hint('The face finder could not start. Check your connection, then open the photo again.'); } return; }
    if (me !== ticket) return;
    people = found.map(f => ({ ...f, on: true })); light = Effects.readPhoto(original.data, people.map(f => f.white)); layers = []; busy(''); drawMarks();
    if (!people.length) return hint('No face found. Try a photo where the face is larger, well lit and turned to the camera.');
    hint(people.length === 1 ? 'Found 1 face.' : `Found ${people.length} faces. Tap a face to leave that person unedited.`);
    $('apply').disabled = false;
  }

  function fit() {
    if (!view.width || !original) return;
    const s = $('stage'), k = Math.min(s.clientWidth / view.width, s.clientHeight / view.height);
    $('frame').style.width = Math.floor(view.width * k) + 'px'; $('frame').style.height = Math.floor(view.height * k) + 'px';
  }
  const watch = new ResizeObserver(fit); watch.observe($('stage'));

  // ---------- People ----------
  function drawMarks() {
    const m = $('marks'); m.setAttribute('viewBox', `0 0 ${view.width} ${view.height}`);
    m.replaceChildren(...people.map((f, i) => {
      const el = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      el.setAttribute('d', 'M' + f.outline.map(q => q[0].toFixed(1) + ' ' + q[1].toFixed(1)).join('L') + 'Z');
      el.setAttribute('role', 'button'); el.setAttribute('tabindex', '0'); el.setAttribute('aria-label', `Edit person ${i + 1}`); el.setAttribute('aria-pressed', f.on);
      el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(i); } });
      el.dataset.i = i; return el;
    }));
  }
  function toggle(i) {
    const f = people[i]; f.on = !f.on; $('marks').children[i].setAttribute('aria-pressed', f.on);
    const off = people.filter(p => !p.on).length;
    hint(off ? (off === people.length ? 'Nobody is being edited. Tap a face to include them.' : `${off} of ${people.length} left unedited. Tap again to include them.`) : people.length === 1 ? 'Editing 1 face.' : `Editing all ${people.length} faces.`);
    if (root.classList.contains('applied')) redraw();
  }

  // Tap a face to skip it; press and hold anywhere to see the original.
  let timer = 0, held = false, downAt = null;
  const compare = on => { if (!original || !root.classList.contains('applied')) return; if (root.classList.contains('comparing') === on) return; root.classList.toggle('comparing', on); on ? ctx.putImageData(original, 0, 0) : redraw(); };
  $('stage').addEventListener('pointerdown', e => { held = false; downAt = [e.clientX, e.clientY]; clearTimeout(timer); timer = setTimeout(() => { held = true; compare(true); }, 220); });
  addEventListener('pointerup', e => {
    clearTimeout(timer); compare(false);
    const mark = e.target.closest?.('#marks path');
    if (downAt && !held && mark && Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) < 12) toggle(+mark.dataset.i);
    downAt = null;
  });
  addEventListener('pointercancel', () => { clearTimeout(timer); downAt = null; compare(false); });
  $('edit').addEventListener('contextmenu', e => e.preventDefault());
  $('compare').addEventListener('pointerdown', () => compare(true));
  $('compare').addEventListener('keydown', e => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) compare(true); });
  $('compare').addEventListener('keyup', () => compare(false));
  $('compare').addEventListener('blur', () => compare(false));

  // ---------- Editing ----------
  const floats = a => { const o = new Float32Array(a.length); for (let i = 0; i < o.length; i++) o[i] = a[i] / 255; return o; };
  function layerFor(i) {
    return layers[i] ||= (() => {
      const f = people[i], m = f.maps, src = ctx.createImageData(m.w, m.h), O = original.data, W = original.width;
      for (let y = 0; y < m.h; y++) { const a = ((y + m.y) * W + m.x) * 4; src.data.set(O.subarray(a, a + m.w * 4), y * m.w * 4); }
      return { src, L: Effects.prepare(src.data, m.w, m.h, { skin: floats(m.skin), under: floats(m.under), shine: floats(m.shine), light: floats(m.light), features: floats(m.features) }, f.w) };
    })();
  }
  let queued = false;
  function redraw() {
    if (queued) return; queued = true;
    requestAnimationFrame(() => {
      queued = false;
      if (!original || root.classList.contains('comparing')) return;
      const out = new ImageData(new Uint8ClampedArray(original.data), original.width, original.height), s = strengths(), W = out.width;
      people.forEach((f, i) => {
        if (!f.on) return;
        const { src, L } = layerFor(i), m = f.maps, part = new Uint8ClampedArray(src.data);
        Effects.compose(L, s, f.tone, part, src.data);
        for (let y = 0; y < m.h; y++) for (let x = 0; x < m.w; x++) {
          const a = (y * m.w + x) * 4; if (!m.light[a / 4]) continue;
          const b = ((y + m.y) * W + x + m.x) * 4;
          for (let c = 0; c < 3; c++) out.data[b + c] += part[a + c] - src.data[a + c];
        }
      });
      if (s.clean) Effects.applyTable(out.data, Effects.photoTable(light, s.clean));
      ctx.putImageData(out, 0, 0);
    });
  }
  $('apply').onclick = async () => {
    const me = ticket; $('apply').disabled = true; busy('Sleeping on it'); await pause();
    for (let i = 0; i < people.length; i++) { if (me !== ticket) return; layerFor(i); await pause(); }
    root.classList.add('applied'); $('save').disabled = false; busy(''); fit(); redraw();
    hint(people.length > 1 ? 'Tap a face to leave that person unedited.' : 'Hold the photo to see the original.');
  };

  // ---------- Saving ----------
  // The full-size photo is worked in tiles so a phone does not run out of memory.
  async function renderFull() {
    const out = canvas(photo.width, photo.height), o = out.getContext('2d', { willReadFrequently: true }), p = photo.getContext('2d', { willReadFrequently: true });
    o.drawImage(photo, 0, 0);
    const k = photo.width / view.width, s = strengths(), CORE = 768;
    for (const f of people) {
      if (!f.on) continue;
      const m = f.maps, fw = f.w * k, edge = Math.ceil(fw * .2) + 4;
      const X0 = Math.max(0, Math.floor(m.x * k)), Y0 = Math.max(0, Math.floor(m.y * k)), X1 = Math.min(out.width, Math.ceil((m.x + m.w) * k)), Y1 = Math.min(out.height, Math.ceil((m.y + m.h) * k));
      for (let cy = Y0; cy < Y1; cy += CORE) for (let cx = X0; cx < X1; cx += CORE) {
        const ex = Math.min(X1, cx + CORE), ey = Math.min(Y1, cy + CORE);
        const x0 = Math.max(X0, cx - edge), y0 = Math.max(Y0, cy - edge), w = Math.min(X1, ex + edge) - x0, h = Math.min(Y1, ey + edge) - y0;
        const map = a => grow(a, m, k, x0, y0, w, h), lit = map(m.light); let any = false;
        for (let y = cy - y0; y < ey - y0 && !any; y += 2) for (let x = cx - x0; x < ex - x0; x += 2) if (lit[y * w + x] > .004) { any = true; break; }
        if (!any) continue;
        const src = p.getImageData(x0, y0, w, h), dst = o.getImageData(x0, y0, w, h);
        const L = Effects.prepare(src.data, w, h, { skin: map(m.skin), light: lit, features: map(m.features), under: map(m.under), shine: map(m.shine) }, fw);
        Effects.compose(L, s, f.tone, dst.data, src.data, { x0: cx - x0, y0: cy - y0, x1: ex - x0, y1: ey - y0 });
        o.putImageData(dst, x0, y0, cx - x0, cy - y0, ex - cx, ey - cy);
        await pause();
      }
    }
    if (s.clean) {
      const t = Effects.photoTable(light, s.clean);
      for (let y = 0; y < out.height; y += 512) { const d = o.getImageData(0, y, out.width, Math.min(512, out.height - y)); Effects.applyTable(d.data, t); o.putImageData(d, 0, y); await pause(); }
    }
    return out;
  }
  // Enlarges a map to full size with smooth steps between its pixels.
  function grow(map, m, k, x0, y0, w, h) {
    const out = new Float32Array(w * h), xs = new Int32Array(w), fx = new Float32Array(w);
    for (let x = 0; x < w; x++) { const u = Math.min(m.w - 1, Math.max(0, (x + x0 + .5) / k - .5 - m.x)); xs[x] = u; fx[x] = u - xs[x]; }
    for (let y = 0; y < h; y++) {
      const v = Math.min(m.h - 1, Math.max(0, (y + y0 + .5) / k - .5 - m.y)), a = Math.floor(v), t = v - a, r0 = a * m.w, r1 = Math.min(m.h - 1, a + 1) * m.w;
      for (let x = 0; x < w; x++) {
        const i = xs[x], j = Math.min(m.w - 1, i + 1), f = fx[x];
        out[y * w + x] = ((map[r0 + i] * (1 - f) + map[r0 + j] * f) * (1 - t) + (map[r1 + i] * (1 - f) + map[r1 + j] * f) * t) / 255;
      }
    }
    return out;
  }

  const saver = Promise.resolve(window.claude?.use?.('downloads')).catch(() => null);
  let downloads = null; saver.then(d => { downloads = d || null; });
  const HOLD = 'Press and hold the photo above, then choose Save to Photos.';
  function canShare() { try { return !window.claude && !!navigator.canShare?.({ files: [finished] }); } catch { return false; } }
  $('save').onclick = async () => {
    const me = ticket; busy('Preparing the full-size photo'); $('save').disabled = true; await pause();
    let blob;
    try { const full = await renderFull(); blob = await new Promise(r => full.toBlob(r, 'image/jpeg', .94)); drop(full); } catch (e) { console.error(e); }
    if (me !== ticket) return;
    busy(''); $('save').disabled = false;
    if (!blob) return hint('This photo could not be prepared. Close other tabs and try again.');
    finished = new File([blob], base + '-8hours.jpg', { type: 'image/jpeg' });
    if (blobUrl) URL.revokeObjectURL(blobUrl); blobUrl = URL.createObjectURL(finished); $('result').src = blobUrl;
    const button = !!downloads || canShare() || !window.claude;
    $('saveNow').hidden = !button; $('saveNow').style.display = button ? '' : 'none';
    $('doneNote').textContent = button ? 'Tap Save photo, or press and hold the photo and choose Save to Photos.' : HOLD;
    $('done').showModal();
  };
  $('saveNow').onclick = async () => {
    try {
      if (downloads) { await downloads.save({ filename: finished.name, data: finished }); $('doneNote').textContent = 'Saved.'; }
      else if (canShare()) await navigator.share({ files: [finished] });
      else { const a = Object.assign(document.createElement('a'), { href: blobUrl, download: finished.name }); a.click(); }
    } catch (e) { $('doneNote').textContent = e?.code === 'declined' || e?.name === 'AbortError' ? 'Not saved yet. Tap Save photo when you are ready.' : 'Saving did not work here. ' + HOLD; }
  };
  $('close').onclick = () => $('done').close();

  // Fetch the face finder early so the first photo is quick.
  setTimeout(() => Mask.load().catch(() => {}), 300);
}
