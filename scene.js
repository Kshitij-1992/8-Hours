/* Start screen: dragging the sleep slider moves the scene from night (0) to morning (8). */
{
  const $ = id => document.getElementById(id), root = document.documentElement, sleep = $('sleep');
  const SKY = [[0, [23, 20, 63]], [3.5, [50, 44, 116]], [5.4, [196, 104, 118]], [6.6, [250, 186, 150]], [8, [169, 211, 234]]];
  const NUM = [[0, [246, 238, 214]], [4, [246, 238, 214]], [6.4, [255, 120, 60]], [8, [255, 83, 36]]];
  const CLOTH = [[0, [112, 32, 56]], [4, [150, 42, 58]], [8, [255, 83, 36]]];
  const SHEET = [[0, [128, 126, 178]], [4, [170, 160, 196]], [8, [255, 244, 223]]];
  const MOOD = ['Slept 0 hours. Rough night.', 'Slept 1 hour. Barely a nap.', 'Slept 2 hours. Still dark out.', 'Slept 3 hours. Not enough.', 'Slept 4 hours. Halfway there.', 'Slept 5 hours. Sun is coming up.', 'Slept 6 hours. Getting better.', 'Slept 7 hours. Almost rested.', 'Slept 8 hours. Good morning.'];
  const at = (keys, h) => {
    let i = 1; while (i < keys.length - 1 && h > keys[i][0]) i++;
    const [x0, a] = keys[i - 1], [x1, b] = keys[i], t = Math.min(1, Math.max(0, (h - x0) / (x1 - x0)));
    return 'rgb(' + a.map((v, k) => Math.round(v + (b[k] - v) * t)).join(' ') + ')';
  };
  function show(h) {
    const n = Math.floor(h + .15), t = Math.min(1, Math.max(0, (h - 2.5) / 5)), am = t * t * (3 - 2 * t), set = (k, v) => root.style.setProperty(k, v);
    set('--sky', at(SKY, h)); set('--num', at(NUM, h)); set('--cloth', at(CLOTH, h)); set('--sheet', at(SHEET, h));
    set('--stars', Math.max(0, 1 - h / 4.5)); set('--am', am); set('--moon', Math.max(0, h - 1) * 4 + 7 + 'px');
    $('start').classList.toggle('dim', h < 6);
    $('count').textContent = n; $('mood').textContent = MOOD[n]; sleep.setAttribute('aria-valuetext', MOOD[n]);
    sleep.style.setProperty('--b', h / 8 * 100 + '%');
  }
  let run = 0;
  sleep.addEventListener('input', () => { run++; show(+sleep.value); });
  sleep.addEventListener('pointerdown', () => { run++; });
  // Opening: one night passes. It rests on 8, and any touch takes over.
  show(8);
  if (!matchMedia('(prefers-reduced-motion:reduce)').matches) {
    const me = run; show(0); sleep.value = 0;
    const ready = Promise.all([...document.querySelectorAll('#pair img')].map(i => i.decode().catch(() => {})).concat((document.fonts?.load?.('900 40px Unbounded') || Promise.resolve()).catch(() => {})));
    // Never wait long: the scene must always end on 8.
    Promise.race([ready, new Promise(r => setTimeout(r, 2500))]).then(() => {
      const t0 = performance.now() + 500, D = 2600;
      const step = now => {
        if (me !== run) return;
        const t = Math.min(1, Math.max(0, (now - t0) / D)), h = 8 * (t < .5 ? 2 * t * t : 1 - (2 - 2 * t) ** 2 / 2);
        sleep.value = h; show(h); if (t < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
  }
}
