// CDP verification harness for the "Colour by" feature (PART 2).
// Drives headless Chrome against http://localhost:8765/?debug=1 and asserts the
// full check matrix: 8 colour modes x 2 datasets, legend counts vs independently
// computed expectations, camera/coordinate/size invariance, genre-filter
// independence, dataset switching, search, hover tooltips, pinned details,
// missing-metadata handling and console-error freedom.
//
// expected-colorby.json holds the ground truth: per-dataset, per-mode legend
// counts computed INDEPENDENTLY in Python from docs/data/movies.json +
// docs/data/writing-style.json (never from the frontend code), plus hover/pin
// probe indices. The page must be served from docs/ on :8765 and the app's
// ?debug=1 hook must be present (docs/app.js).
import { readFileSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..'); // tools/ sits at the repo root
const SCRATCH = join(tmpdir(), 'cdp-verify-out');
const EXPECTED = JSON.parse(readFileSync(join(HERE, 'expected-colorby.json'), 'utf8'));
const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = 9333;
const PROFILE = join(tmpdir(), 'cdp-verify-profile');
const PAGE = 'http://localhost:8765/?debug=1';
const PLAIN = 'http://localhost:8765/';
const NEUTRAL_RGB = 'rgb(238, 243, 255)'; // #eef3ff

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0, fail = 0;
const failures = [];
const check = (name, ok, detail = '') => {
  if (ok) { pass++; console.log(`  PASS  ${name}`); }
  else { fail++; failures.push(detail ? `${name} — ${detail}` : name); console.log(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`); }
};
const eq = (name, got, want) =>
  check(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);

// ---- launch chrome -----------------------------------------------------------
rmSync(PROFILE, { recursive: true, force: true });
mkdirSync(SCRATCH, { recursive: true });
const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${PROFILE}`,
  '--no-first-run', '--no-default-browser-check', '--enable-unsafe-swiftshader',
  '--window-size=1680,1050', 'about:blank',
], { stdio: 'ignore' });

const cleanup = () => { try { chrome.kill('SIGKILL'); } catch {} };
process.on('exit', cleanup);

try {
  // ---- connect ----------------------------------------------------------------
  let version = null;
  for (let k = 0; k < 100 && !version; k++) {
    try { const r = await fetch(`http://127.0.0.1:${PORT}/json/version`); if (r.ok) version = await r.json(); } catch {}
    if (!version) await sleep(200);
  }
  if (!version) throw new Error('Chrome DevTools never came up');
  console.log(`Chrome ${version['Chrome-Version'] ?? ''} devtools on :${PORT}`);

  let ws = null;
  for (let k = 0; k < 50 && !ws; k++) {
    try {
      const tabs = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
      const tab = tabs.find((t) => t.type === 'page');
      if (tab) ws = new WebSocket(tab.webSocketDebuggerUrl);
    } catch {}
    if (!ws) await sleep(200);
  }
  if (!ws) throw new Error('no page target');
  await new Promise((res, rej) => { ws.addEventListener('open', res, { once: true }); ws.addEventListener('error', rej, { once: true }); });

  // ---- minimal CDP client ------------------------------------------------------
  let nextId = 1;
  const pending = new Map();
  const eventFns = new Set();
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
    } else if (msg.method) {
      for (const fn of eventFns) fn(msg);
    }
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = nextId++;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const evaluate = async (expression) => {
    const res = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (res.exceptionDetails) {
      const d = res.exceptionDetails.exception?.description ?? res.exceptionDetails.text;
      throw new Error(`page exception: ${d}`);
    }
    return res.result.value;
  };

  // ---- error collection --------------------------------------------------------
  const errors = [];      // real app errors
  const ignored = [];     // favicon-style network noise
  eventFns.add((msg) => {
    if (msg.method === 'Runtime.exceptionThrown') {
      errors.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
    } else if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
      errors.push(msg.params.args.map((a) => a.value ?? a.description).join(' '));
    } else if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
      const e = msg.params.entry;
      (e.url || '').includes('favicon') ? ignored.push(e.text) : errors.push(`[${e.source}] ${e.text}`);
    }
  });
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Page.enable');

  // ---- load the page -----------------------------------------------------------
  await send('Page.navigate', { url: PAGE });
  await new Promise((res) => {
    const fn = (msg) => { if (msg.method === 'Page.loadEventFired') { eventFns.delete(fn); res(); } };
    eventFns.add(fn);
    setTimeout(res, 15000);
  });

  // wait until the app is ready (or report the WebGL failure message)
  const ready = await evaluate(`(async () => {
    for (let k = 0; k < 250; k++) {
      if (window.__viz && document.querySelector('#genre-legend')?.children.length) return 'ready';
      const l = document.getElementById('space-loading');
      if (l && /WebGL/.test(l.textContent)) return 'webgl-failed';
      await new Promise((r) => setTimeout(r, 100));
    }
    return 'timeout';
  })()`);
  if (ready !== 'ready') throw new Error(`app never became ready (${ready}); loading text: ${await evaluate(`document.getElementById('space-loading')?.textContent ?? '(removed)'`)}`);
  console.log('app ready');

  // ---- helpers ------------------------------------------------------------------
  const state = () => evaluate('window.__viz.state()');
  const legend = () => evaluate(`(() => {
    const box = document.querySelector('#color-legend');
    if (!box) return { missing: true };
    if (box.hidden) return { hidden: true };
    return {
      hidden: false,
      title: box.querySelector('label')?.textContent ?? null,
      rows: [...box.querySelectorAll('.ml-row')].map((r) => ({
        label: r.children[1].textContent,
        count: r.children[2] ? r.children[2].textContent : null,
      })),
      gradLabels: [...box.querySelectorAll('.grad-labels span')].map((s) => s.textContent),
      note: box.querySelector('.mode-note')?.textContent ?? null,
    };
  })()`);
  const firstSwatchBg = () => evaluate(`getComputedStyle(document.querySelector('#genre-legend i')).backgroundColor`);
  const setMode = async (mode) => {
    await evaluate(`(() => { const s = document.querySelector('#opt-colorby'); s.value = ${JSON.stringify(mode)}; s.dispatchEvent(new Event('change')); })()`);
    await sleep(950); // > the 800 ms crossfade
  };
  const clickGenreRow = (name) => evaluate(`(() => {
    const row = [...document.querySelectorAll('#genre-legend > div')].find((d) => d.querySelector('.g-name')?.textContent === ${JSON.stringify(name)});
    if (!row) return false; row.click(); return true;
  })()`);
  const switchDataset = async (name) => {
    await evaluate(`(() => { const r = document.querySelector('input[name="ds-input"][value="${name}"]'); r.checked = true; r.dispatchEvent(new Event('change')); })()`);
    await sleep(400);
  };
  // hover the given candidate indices in order; first unambiguous raycast wins
  const hoverProbe = async (candidates) => {
    // first leave any previous hover, so the tooltip is re-rendered for the new mode
    await evaluate(`(() => { const cv = document.querySelector('#space-canvas canvas') ?? document.querySelector('canvas'); cv.dispatchEvent(new PointerEvent('pointerleave', { bubbles: true })); })()`);
    await sleep(150);
    const rect = await evaluate(`(() => { const cv = document.querySelector('#space-canvas canvas') ?? document.querySelector('canvas'); const r = cv.getBoundingClientRect(); return { l: r.left, t: r.top, w: r.width, h: r.height }; })()`);
    for (const c of candidates) {
      if (c < 0 || c >= 16287) continue;
      const pt = await evaluate(`window.__viz.project(${c})`);
      if (!pt || !isFinite(pt.x)) continue;
      if (pt.x < rect.l || pt.x > rect.l + rect.w || pt.y < rect.t || pt.y > rect.t + rect.h) continue; // off-screen
      await evaluate(`(() => {
        const cv = document.querySelector('#space-canvas canvas') ?? document.querySelector('canvas');
        cv.dispatchEvent(new PointerEvent('pointermove', { clientX: ${pt.x}, clientY: ${pt.y}, bubbles: true }));
      })()`);
      await sleep(350);
      const s = await state();
      if (s.hovered === c) {
        return evaluate(`(() => { const t = document.querySelector('#space-tooltip');
          return t.hidden ? null : { html: t.innerHTML, genreOff: t.querySelector('.g')?.classList.contains('off') ?? null }; })()`);
      }
    }
    return null;
  };
  // missing-overview movies that are spatially isolated AND unoccluded from the
  // live camera — a point only hovers if nothing else lies within the 0.03 raycast
  // threshold between the camera and it (3-D isolation alone is not enough).
  const visibleIsolatedMissing = async (want) => {
    const mv = JSON.parse(readFileSync(join(REPO, 'docs/data/movies.json'), 'utf8'));
    const wsj = JSON.parse(readFileSync(join(REPO, 'docs/data/writing-style.json'), 'utf8'));
    const pres = mv.datasets.full.pca.map((p, i) => (p ? i : -1)).filter((i) => i >= 0);
    const missing = pres.filter((i) => wsj.styleById[String(mv.movies[i].id)] === 'missing');
    const cam = (await state()).cam;
    const nn = (p) => { // nearest-neighbour distance of p among all present points
      let best = Infinity;
      for (const q of pres) if (q !== p) {
        const d = (mv.datasets.full.pca[p][0] - mv.datasets.full.pca[q][0]) ** 2
                + (mv.datasets.full.pca[p][1] - mv.datasets.full.pca[q][1]) ** 2
                + (mv.datasets.full.pca[p][2] - mv.datasets.full.pca[q][2]) ** 2;
        if (d < best) best = d;
      }
      return Math.sqrt(best);
    };
    const occluded = (p) => { // any present point within 0.03 of the camera→p segment, closer to the camera
      const [px, py, pz] = mv.datasets.full.pca[p];
      const vx = px - cam[0], vy = py - cam[1], vz = pz - cam[2];
      const len2 = vx * vx + vy * vy + vz * vz;
      for (const q of pres) {
        if (q === p) continue;
        const [qx, qy, qz] = mv.datasets.full.pca[q];
        const wx = qx - cam[0], wy = qy - cam[1], wz = qz - cam[2];
        const t = (wx * vx + wy * vy + wz * vz) / len2; // projection along the segment
        if (t <= 0.001 || t >= 0.999) continue;          // not between camera and p
        const dx = wx - t * vx, dy = wy - t * vy, dz = wz - t * vz;
        if (dx * dx + dy * dy + dz * dz <= 0.03 * 0.03) return true;
      }
      return false;
    };
    const scored = missing.map((i) => ({ i, d: nn(i) })).sort((a, b) => b.d - a.d).slice(0, 40);
    const out = [];
    for (const { i } of scored) {
      if (!occluded(i)) out.push(i);
      if (out.length >= want) break;
    }
    return out;
  };

  // ---- setup: freeze the camera (auto-rotate off) -------------------------------
  await evaluate(`(() => { const c = document.querySelector('#opt-spin'); c.checked = false; c.dispatchEvent(new Event('change')); })()`);
  await sleep(2500); // let OrbitControls damping inertia fully settle
  // camera components compared with a small tolerance: residual damping drift is
  // ~1e-4 over the test, while any real camera jump would be >= 1e-2.
  const camClose = (a, b) => a.cam.every((v, k) => Math.abs(v - b.cam[k]) < 1e-3)
    && a.target.every((v, k) => Math.abs(v - b.target[k]) < 1e-3);
  const base = await state();
  check('baseline: full dataset, genre mode, 16,287 indexed', base.dsName === 'full' && base.colorMode === 'genre' && base.indexCount === 16287,
    JSON.stringify({ ds: base.dsName, mode: base.colorMode, idx: base.indexCount }));
  check('baseline: mode legend hidden in Genre mode (no duplication)', (await legend()).hidden === true);
  check('baseline: genre swatches coloured', (await firstSwatchBg()) !== NEUTRAL_RGB, await firstSwatchBg());

  // ---- select contents ----------------------------------------------------------
  const sel = await evaluate(`(() => { const s = document.querySelector('#opt-colorby');
    return { count: s.options.length, values: [...s.options].map((o) => o.value), disabled: [...s.options].filter((o) => o.disabled).map((o) => o.value) }; })()`);
  eq('select: 8 modes in order', sel.values, ['genre', 'style', 'source', 'type', 'decade', 'length', 'popularity', 'none']);
  eq('select: nothing disabled (writing-style.json loaded)', sel.disabled, []);

  // ---- animation is real and wall-clock timed -----------------------------------
  await evaluate(`(() => { const s = document.querySelector('#opt-colorby'); s.value = 'style'; s.dispatchEvent(new Event('change')); })()`);
  await sleep(400);
  const mid = (await state()).colorMix;
  await sleep(600);
  const end = (await state()).colorMix;
  check('animation: colourMix mid-fade at ~400 ms is between 0 and 1', mid > 0.05 && mid < 0.95, `colorMix=${mid}`);
  check('animation: settles at 1 after ~1 s', end === 1, `colorMix=${end}`);
  await setMode('genre');

  // ---- the 8-mode loop with invariance + legend checks ---------------------------
  const MODES = ['genre', 'style', 'source', 'type', 'decade', 'length', 'popularity', 'none'];
  for (const mode of MODES) {
    await setMode(mode);
    const s = await state();
    const tag = `[${mode}]`;
    check(`${tag} mode applied`, s.colorMode === mode);
    check(`${tag} positions untouched`, s.posHash === base.posHash);
    check(`${tag} size encoding untouched`, s.sizeHash === base.sizeHash);
    check(`${tag} camera untouched`, camClose(base, s));
    check(`${tag} index untouched`, s.indexCount === base.indexCount);
    if (mode !== 'genre') check(`${tag} colours actually changed`, s.colHash !== base.colHash);
    check(`${tag} genre swatches ${mode === 'genre' ? 'coloured' : 'neutralised'}`,
      mode === 'genre' ? (await firstSwatchBg()) !== NEUTRAL_RGB : (await firstSwatchBg()) === NEUTRAL_RGB);

    const lg = await legend();
    const E = EXPECTED.full;
    if (mode === 'genre' || mode === 'none') {
      check(`${tag} mode legend hidden`, lg.hidden === true);
    } else if (mode === 'style') {
      eq(`${tag} legend title`, lg.title, 'Overview writing style');
      eq(`${tag} style counts`, Object.fromEntries(lg.rows.map((r) => [r.label, r.count])), {
        'Encyclopaedic introduction': '2,664', 'Narrative / teaser': '5,066',
        'Other / unclassified': '8,262', 'Missing overview': '295',
      });
    } else if (mode === 'source') {
      eq(`${tag} source counts`, Object.fromEntries(lg.rows.map((r) => [r.label, r.count])), { MovieLens: '9,742', TMDB: '6,545' });
    } else if (mode === 'type') {
      eq(`${tag} type counts`, Object.fromEntries(lg.rows.map((r) => [r.label, r.count])), { Movie: '11,834', 'TV series': '4,453' });
    } else if (mode === 'decade') {
      const got = Object.fromEntries(lg.rows.filter((r) => r.label !== 'unknown').map((r) => [r.label, Number(r.count.replaceAll(',', ''))]));
      const want = Object.fromEntries(Object.entries(E.decades).map(([d, c]) => [`${d}s`, c]));
      eq(`${tag} decade counts`, got, want);
      eq(`${tag} unknown-year count`, Number(lg.rows.find((r) => r.label === 'unknown')?.count.replaceAll(',', '')), 13);
    } else if (mode === 'length') {
      eq(`${tag} length scale labels`, lg.gradLabels, ['45', '269', '2,010']);
      eq(`${tag} no-overview count`, lg.rows.find((r) => r.label === 'no overview')?.count, '295');
      check(`${tag} scale note mentions fixed scale`, /fixed scale/i.test(lg.note ?? ''), lg.note);
    } else if (mode === 'popularity') {
      eq(`${tag} popularity scale labels`, lg.gradLabels, ['0th', '50th', '100th']);
      check(`${tag} normalisation explained (per-source populations)`,
        /MovieLens 9,742/.test(lg.note ?? '') && /TMDB 6,545/.test(lg.note ?? '') && /not comparable|never ranked across sources/i.test(lg.note ?? ''), lg.note);
    }
  }

  // ---- genre filtering is independent of the colouring mode ----------------------
  await setMode('style');
  check('filter: clicked Action row', (await clickGenreRow('Action')) === true);
  await sleep(250);
  let s = await state();
  check('filter: Action hidden from index', s.hiddenGenres.includes('Action') && s.indexCount === 16287 - 2522, `indexCount=${s.indexCount}`);
  check('filter: positions untouched by filtering', s.posHash === base.posHash);
  const lgStyle = await legend();
  eq('filter: style legend recounts without Action', Object.fromEntries(lgStyle.rows.map((r) => [r.label, r.count])), {
    'Encyclopaedic introduction': '2,045', 'Narrative / teaser': '4,329',
    'Other / unclassified': '7,142', 'Missing overview': '249',
  });
  await setMode('source');
  s = await state();
  const lgSrc = await legend();
  eq('filter: source mode recounts without Action (points unmoved)', Object.fromEntries(lgSrc.rows.map((r) => [r.label, r.count])), { MovieLens: '7,914', TMDB: '5,851' });
  check('filter: positions still untouched', s.posHash === base.posHash && s.indexCount === 16287 - 2522);
  check('filter: un-hide Action', (await clickGenreRow('Action')) === true);
  await sleep(250);
  s = await state();
  check('filter: index restored', s.indexCount === 16287 && s.hiddenGenres.length === 0);
  await setMode('genre');

  // ---- pinned-movie dataset-switch regression (missing-overview movie) ------------
  await evaluate(`window.__viz.pin(${EXPECTED.probe.missIdx})`);
  await sleep(250);
  check('pin: movie pinned in full dataset', (await state()).pinned === EXPECTED.probe.missIdx);
  await switchDataset('contentOnly');
  s = await state();
  const dsNote = await evaluate(`(() => { const d = document.querySelector('#ds-note'); return d.hidden ? null : d.textContent; })()`);
  check('dataset switch: pinned movie without content-only embedding is cleared with an explanation',
    s.pinned === -1 && /no overview/.test(dsNote ?? '') && /pin cleared/.test(dsNote ?? ''), dsNote);
  check('dataset switch: camera untouched', camClose(base, s));

  // ---- content-only dataset: legend counts ---------------------------------------
  const EC = EXPECTED.contentOnly;
  await setMode('style');
  eq('contentOnly: style legend (no missing class present)', Object.fromEntries((await legend()).rows.map((r) => [r.label, r.count])), {
    'Encyclopaedic introduction': '2,664', 'Narrative / teaser': '5,066',
    'Other / unclassified': '8,262', 'Missing overview': '0',
  });
  await setMode('length');
  eq('contentOnly: length legend has no "no overview" population', (await legend()).rows.find((r) => r.label === 'no overview')?.count, '0');
  await setMode('source');
  eq('contentOnly: source counts', Object.fromEntries((await legend()).rows.map((r) => [r.label, r.count])), { MovieLens: '9,447', TMDB: '6,545' });
  await setMode('type');
  eq('contentOnly: type counts', Object.fromEntries((await legend()).rows.map((r) => [r.label, r.count])), { Movie: '11,539', 'TV series': '4,453' });
  await setMode('decade');
  const lgDec = await legend();
  eq('contentOnly: decade counts', Object.fromEntries(lgDec.rows.filter((r) => r.label !== 'unknown').map((r) => [r.label, Number(r.count.replaceAll(',', ''))])),
    Object.fromEntries(Object.entries(EC.decades).map(([d, c]) => [`${d}s`, c])));
  eq('contentOnly: unknown-year count', Number(lgDec.rows.find((r) => r.label === 'unknown')?.count.replaceAll(',', '')), 8);
  s = await state();
  check('contentOnly: index reflects membership (15,992)', s.indexCount === 15992, `indexCount=${s.indexCount}`);
  check('contentOnly: positions changed (new PCA), colour mode kept', s.posHash !== base.posHash && s.colorMode === 'decade');
  await switchDataset('full');
  await setMode('genre');
  s = await state();
  check('back to full: index + positions restored', s.indexCount === 16287 && s.posHash === base.posHash);

  // ---- title search survives colour-mode switches --------------------------------
  await evaluate(`(() => { const s = document.querySelector('#space-search'); s.value = 'matrix'; s.dispatchEvent(new Event('input')); })()`);
  await sleep(600);
  s = await state();
  const rows = await evaluate(`document.querySelectorAll('#search-results button').length`);
  check('search: "matrix" produced highlighted hits', s.searchHits.length > 0 && rows > 0, `hits=${s.searchHits.length} rows=${rows}`);
  const hitsBefore = s.searchHits.join(',');
  await setMode('style');
  s = await state();
  check('search: highlights preserved across a colour-mode switch', s.searchHits.join(',') === hitsBefore && s.posHash === base.posHash);
  await evaluate(`(() => { const s = document.querySelector('#space-search'); s.value = ''; s.dispatchEvent(new Event('input')); })()`);
  await sleep(400);
  check('search: cleared', (await state()).searchHits.length === 0);
  await setMode('genre');

  // ---- hover tooltips carry the active attribute ----------------------------------
  const encIdx = EXPECTED.probe.encIdx;
  const encCands = [encIdx, encIdx + 1, encIdx + 2, encIdx - 1, encIdx - 2, encIdx + 3];
  await setMode('style');
  let tip = await hoverProbe(encCands);
  check('tooltip (style): shown for the hovered movie with its style value',
    !!tip && tip.html.includes('Colour by Overview writing style: Encyclopaedic introduction') && tip.genreOff === true,
    tip ? tip.html.slice(0, 120) : 'no hover hit');
  await setMode('length');
  // missing-overview movies that are isolated AND unoccluded from the live camera
  const missCands = await visibleIsolatedMissing(3);
  console.log(`  info  unoccluded missing-overview candidates: ${JSON.stringify(missCands)}`);
  tip = await hoverProbe(missCands);
  check('tooltip (length): missing-overview movie reports "no overview"',
    !!tip && tip.html.includes('Colour by Overview length: no overview'), tip ? tip.html.slice(0, 120) : 'no hover hit');
  await setMode('popularity');
  tip = await hoverProbe(encCands);
  check('tooltip (popularity): percentile-within-source value',
    !!tip && /Colour by Popularity \(within source\): \d+\w+ percentile within (MovieLens|TMDB) rating counts/.test(tip.html),
    tip ? tip.html.slice(0, 160) : 'no hover hit');
  await setMode('none');
  tip = await hoverProbe(encCands);
  check('tooltip (none): states colouring is neutral', !!tip && tip.html.includes('Colouring: none — neutral'), tip ? tip.html.slice(0, 120) : 'no hover hit');
  await setMode('genre');
  tip = await hoverProbe(encCands);
  check('tooltip (genre): genre indicator NOT neutralised', !!tip && tip.genreOff === false && tip.html.includes('Colour by Genre:'), tip ? tip.html.slice(0, 120) : 'no hover hit');
  // stale-tooltip regression: switch the colour mode while a movie stays hovered —
  // the open tooltip must refresh in place (the render loop only rewrites on hover change)
  await evaluate(`(() => { const s = document.querySelector('#opt-colorby'); s.value = 'style'; s.dispatchEvent(new Event('change')); })()`);
  await sleep(950);
  const tipLive = await evaluate(`(() => { const t = document.querySelector('#space-tooltip'); return t.hidden ? null : t.innerHTML; })()`);
  check('tooltip: refreshes in place when the mode changes under a live hover',
    !!tipLive && tipLive.includes('Colour by Overview writing style:') && !tipLive.includes('Colour by Genre:'),
    (tipLive ?? '').slice(0, 120));

  // ---- pinned-movie details update live with the mode -----------------------------
  await setMode('genre');
  await evaluate(`window.__viz.pin(${encIdx})`);
  await sleep(250);
  let pinTxt = await evaluate(`document.querySelector('#pinned [data-pinattr]')?.textContent ?? null`);
  check('pinned: details show the active attribute', pinTxt === 'Colour by Genre: Animation' || (pinTxt ?? '').startsWith('Colour by Genre:'), pinTxt);
  await setMode('source');
  pinTxt = await evaluate(`document.querySelector('#pinned [data-pinattr]')?.textContent ?? null`);
  check('pinned: attribute line updates in place on mode switch', /^Colour by Data source: (MovieLens|TMDB)$/.test(pinTxt ?? ''), pinTxt);
  await evaluate(`document.querySelector('#unpin')?.click()`);
  await sleep(200);
  check('pinned: cleared', (await state()).pinned === -1);
  // deterministic missing-metadata check (pin needs no raycast)
  await evaluate(`window.__viz.pin(${EXPECTED.probe.missIsoIdx})`);
  await setMode('length');
  pinTxt = await evaluate(`document.querySelector('#pinned [data-pinattr]')?.textContent ?? null`);
  check('pinned (length): missing-overview movie reports "no overview"',
    pinTxt === 'Colour by Overview length: no overview', pinTxt);
  await evaluate(`document.querySelector('#unpin')?.click()`);
  await sleep(200);
  await setMode('genre');

  // ---- Phase B: narrative re-cut, hero cloud, updated chart -------------------------
  const navObj = JSON.parse(await evaluate(`(() => {
    const ids = [...document.querySelectorAll('main > section')].map((s) => s.id);
    const links = [...document.querySelectorAll('.topnav a')].map((a) => a.getAttribute('href'));
    return JSON.stringify({ ids, missing: links.filter((h) => !document.querySelector(h)) });
  })()`));
  check('sections follow the question-driven order 01–08',
    navObj.ids.join(',') === 'question,meaning,search,universe,findings,mystery,lessons,conclusion',
    navObj.ids.join(','));
  check('every topnav link resolves to a section', navObj.missing.length === 0, navObj.missing.join(','));
  check('skip-to-content link present', (await evaluate(`!!document.querySelector('.skip-link')`)) === true);
  check('no horizontal overflow at desktop width',
    (await evaluate(`document.documentElement.scrollWidth <= window.innerWidth + 1`)) === true);

  const provObj = JSON.parse(await evaluate(`(() => {
    const svg = document.querySelector('#corpus-svg');
    if (!svg) return JSON.stringify({ ok: false });
    const g = (sel) => svg.querySelector(sel)?.textContent ?? null;
    return JSON.stringify({
      ok: true,
      ml: g('[data-src-ml]'), tm: g('[data-src-tm]'), total: g('[data-count]'), dims: g('[data-dims]'),
      boxes: svg.querySelectorAll('rect').length,
      attrib: [...document.querySelectorAll('#question p')].some((p) => p.textContent.includes('not endorsed or certified')),
    });
  })()`));
  check('corpus provenance diagram: two open sources merge into the corpus, counts from JSON',
    provObj.ok && provObj.ml === '9,742' && provObj.tm === '6,545' && provObj.total === '16,287' &&
    provObj.dims === '1,998' && provObj.boxes === 4 && provObj.attrib === true,
    JSON.stringify(provObj));
  const srcObj = JSON.parse(await evaluate(`(() => {
    const g = (sel) => document.querySelector(sel)?.textContent ?? null;
    const links = [...document.querySelectorAll('#question a')].map((a) => a.getAttribute('href'));
    return JSON.stringify({ ml: g('[data-ml-t]'), tm: g('[data-tm-t]'), ov: g('[data-tm-o]'),
      links: links.filter((h) => h && (h.includes('grouplens') || h.includes('themoviedb'))).length });
  })()`));
  check('source record panels: live examples from the export + links to both sites',
    srcObj.ml === 'Toy Story (1995)' && (srcObj.tm ?? '').includes('Game of Thrones') &&
    (srcObj.ov ?? '').length > 20 && srcObj.links === 2,
    JSON.stringify(srcObj));

  const heroObj = JSON.parse(await evaluate(`(() => {
    const c = document.querySelector('#hero-cloud');
    if (!c) return JSON.stringify({ ok: false });
    return JSON.stringify({ ok: !!c.getContext('2d') && c.width > 0 && c.height > 0, w: c.clientWidth });
  })()`));
  check('hero Canvas 2D preview present and sized', heroObj.ok === true && heroObj.w > 100, JSON.stringify(heroObj));
  const spinObj = JSON.parse(await evaluate(`(async () => {
    const c = document.querySelector('#hero-cloud');
    const a = c.toDataURL();
    await new Promise((r) => setTimeout(r, 700));
    return JSON.stringify({ changed: a !== c.toDataURL() });
  })()`));
  check('hero cloud animates (slow rotation live)', spinObj.changed === true);

  const chartObj = JSON.parse(await evaluate(`(() => {
    const svg = document.querySelector('#results-chart');
    const n = (c) => svg.querySelectorAll('.' + c).length;
    const ticks = [...svg.querySelectorAll('text')].map((t) => ({ v: t.textContent, anchor: t.getAttribute('text-anchor') })).filter((t) => t.anchor === 'end' && t.v.endsWith('%')).map((t) => t.v);
    const base = svg.querySelector('line[stroke-dasharray="6 5"]');
    return JSON.stringify({ exact: n('b-exact'), content: n('b-content'), pca: n('b-pca'), pca2: n('b-pca2'), base: !!base, baseTitle: base ? base.querySelector('title').textContent : '', ticks });
  })()`));
  check('chart carries all four matched series (A/B × exact/PCA)',
    chartObj.exact === 4 && chartObj.content === 4 && chartObj.pca === 4 && chartObj.pca2 === 4, JSON.stringify(chartObj));
  check('chart keeps the random baseline line, sourced from JSON',
    chartObj.base === true && /random baseline \(full metadata\): \d+\.\d%/.test(chartObj.baseTitle), chartObj.baseTitle);
  check('chart axis ticks are round percentages', chartObj.ticks.join(',') === '0%,20%,40%,60%', chartObj.ticks.join(','));

  const proseObj = JSON.parse(await evaluate(`JSON.stringify({
    shared: document.querySelector('#res-shared10')?.textContent,
    base: document.querySelector('#res-shared-base')?.textContent,
    pres: document.querySelector('#res-preserve')?.textContent,
    presRand: document.querySelector('#res-preserve-rand')?.textContent,
  })`));
  check('81.0% vs 48.3% shared-genre finding surfaced in prose',
    proseObj.shared === '81.0%' && proseObj.base === '48.3%', JSON.stringify(proseObj));
  check('neighbour preservation vs random expectation k/(N−1) surfaced',
    proseObj.pres === '1.4%' && proseObj.presRand === '0.06%', JSON.stringify(proseObj));

  // §06 button must configure the universe in one click (state, not just scroll)
  await evaluate(`document.querySelector('#mystery-repro').click()`);
  await sleep(700);
  const mState = await state();
  const mHidden = (await state()).hiddenGenres;
  const mSel = await evaluate(`document.querySelector('#opt-colorby').value`);
  check('mystery button: content-only + Action-only + neutral colouring',
    mState.dsName === 'contentOnly' && mState.colorMode === 'none' && mSel === 'none' && mHidden.length > 15,
    `${mState.dsName}/${mState.colorMode}/${mSel}/hidden=${mHidden.length}`);
  // restore the documented defaults for the evidence screenshots that follow
  await evaluate(`(() => { const r = document.querySelector('input[name="ds-input"][value="full"]'); r.checked = true; r.dispatchEvent(new Event('change')); })()`);
  await evaluate(`document.querySelector('#genre-showall-vis').click()`);
  await setMode('genre');
  await sleep(300);

  // ---- Phase C: restored educational visualisations --------------------------------
  await evaluate(`(() => { const d = [...document.querySelectorAll('.impl-details')]; [0, 2, 3].forEach((i) => { if (d[i]) d[i].open = true; }); })()`);
  const embObj = JSON.parse(await evaluate(`(() => {
    const bars = document.querySelectorAll('#embed-bars rect').length;
    const opts = document.querySelectorAll('#embed-pick option').length;
    const pick = document.querySelector('#embed-pick');
    pick.value = pick.options[3].value;
    pick.dispatchEvent(new Event('change'));
    return JSON.stringify({ bars, opts, tail: document.querySelector('#embed-tail').textContent.slice(0, 1) });
  })()`));
  check('real-vector bars: 1,998 components + 4-title featured picker',
    embObj.bars === 1998 && embObj.opts === 4 && embObj.tail === '[', JSON.stringify(embObj));
  const playObj = JSON.parse(await evaluate(`(() => {
    const svg = document.querySelector('#dist-svg');
    const sim0 = document.querySelector('#m-sim').textContent;
    const guard0 = document.querySelector('#m-guard').hidden;
    const sr = svg.getBoundingClientRect(), sc = sr.width / 420;
    const at = (x, y, id) => svg.dispatchEvent(new PointerEvent('pointermove', { pointerId: id, clientX: sr.x + x * sc, clientY: sr.y + y * sc, bubbles: true }));
    const down = (id, x, y) => svg.querySelector('#ha').dispatchEvent(new PointerEvent('pointerdown', { pointerId: id, clientX: sr.x + x * sc, clientY: sr.y + y * sc, bubbles: true }));
    down(7, 330, 165); at(210, 210, 7);                       // drag a onto the origin
    svg.dispatchEvent(new PointerEvent('pointerup', { pointerId: 7, bubbles: true }));
    const guard1 = !document.querySelector('#m-guard').hidden, sim1 = document.querySelector('#m-sim').textContent;
    down(8, 210, 210); at(330, 165, 8);                       // drag it back out
    svg.dispatchEvent(new PointerEvent('pointerup', { pointerId: 8, bubbles: true }));
    return JSON.stringify({ sim0, guard0, guard1, sim1, sim2: document.querySelector('#m-sim').textContent });
  })()`));
  check('playground: live readouts, zero-length guard, drag recovery',
    playObj.sim0 !== '–' && playObj.guard0 === true && playObj.guard1 === true &&
    playObj.sim1 === '–' && playObj.sim2 !== '–', JSON.stringify(playObj));
  const matObj = JSON.parse(await evaluate(`(() => {
    const kids = [...document.querySelector('#cos-matrix').children];
    return JSON.stringify({ n: kids.length, diag: kids[6] ? kids[6].textContent : '', hdr: kids[1] ? kids[1].textContent : '' });
  })()`));
  check('cosine matrix: 4×4 from the real featured vectors',
    matObj.n === 25 && matObj.diag === '0.000' && matObj.hdr.length > 0, JSON.stringify(matObj));
  const ragObj = JSON.parse(await evaluate(`(() => {
    const svg = document.querySelector('#rag-svg');
    return JSON.stringify({ boxes: svg.querySelectorAll('rect').length, arrows: svg.querySelectorAll('line').length });
  })()`));
  check('RAG diagram: six-stage simplified pipeline, static (no animation)',
    ragObj.boxes === 6 && ragObj.arrows === 5, JSON.stringify(ragObj));

  // ---- Phase D: guided experiments (state + captions + reset) ----------------------
  const stripObj = JSON.parse(await evaluate(`JSON.stringify({
    chips: document.querySelectorAll('.exp-chips .chip').length,
    panelHidden: document.querySelector('#exp-panel').hidden,
  })`));
  check('experiment strip: four chips, panel closed until a chip is clicked',
    stripObj.chips === 4 && stripObj.panelHidden === true, JSON.stringify(stripObj));

  // empty string = defaults intact; otherwise a comma list of the mismatches.
  // Camera gets a ~1° tolerance: auto-rotate resumes after reset (documented default),
  // so a frame or two of drift between the click and the read is expected.
  const defaultsBad = async () => {
    const st = await state();
    const bad = [];
    if (st.dsName !== 'full') bad.push(`ds=${st.dsName}`);
    if (st.colorMode !== 'genre') bad.push(`color=${st.colorMode}`);
    if (st.hiddenGenres.length) bad.push(`hidden=${st.hiddenGenres.length}`);
    if (st.pinned !== -1) bad.push(`pinned=${st.pinned}`);
    if (st.activeQuery !== -1) bad.push(`q=${st.activeQuery}`);
    if (Math.abs(st.cam[0]) > 0.08 || Math.abs(st.cam[1] - 0.6) > 0.08 || Math.abs(st.cam[2] - 3.2) > 0.08) {
      bad.push(`cam=${st.cam.map((v) => v.toFixed(3)).join(',')}`);
    }
    if (Math.abs(st.target[0]) > 1e-6 || Math.abs(st.target[1]) > 1e-6 || Math.abs(st.target[2]) > 1e-6) bad.push('target drifted');
    return bad.join(' ');
  };
  await evaluate(`document.querySelector('.exp-chips .chip[data-exp="0"]').click()`);
  const e1a = await state();
  await evaluate(`document.querySelector('#exp-next').click()`);
  const e1b = await state();
  const e1cap = await evaluate(`document.querySelector('#exp-caption').textContent`);
  check('E1: content-only + neutral, then genre reveal with the measured share',
    e1a.dsName === 'contentOnly' && e1a.colorMode === 'none' &&
    e1b.colorMode === 'genre' && e1cap.includes('81.0%') && e1cap.includes('48.3%'),
    `${e1a.dsName}/${e1a.colorMode} -> ${e1b.colorMode}`);
  await evaluate(`document.querySelector('#exp-reset').click()`);
  const dE1 = await defaultsBad();
  check('E1 reset restores documented defaults', dE1 === '', dE1);

  await evaluate(`document.querySelector('.exp-chips .chip[data-exp="1"]').click()`);
  const e2a = await state();
  const hash0 = e2a.posHash;
  await evaluate(`document.querySelector('#exp-next').click()`);
  const e2b = await state();
  await evaluate(`document.querySelector('#exp-next').click()`);
  const e2c = await state();
  check('E2: Action-only neutral with curated camera; reveals style then source',
    e2a.dsName === 'contentOnly' && e2a.colorMode === 'none' && e2a.hiddenGenres.length > 15 &&
    Math.abs(e2a.target[0] + 0.12) < 1e-3 && e2b.colorMode === 'style' && e2c.colorMode === 'source',
    `${e2a.colorMode}/${e2a.hiddenGenres.length}/${e2b.colorMode}/${e2c.colorMode}`);
  check('E2 reveals recolour without moving a single point', e2a.posHash === e2c.posHash);
  await evaluate(`document.querySelector('#exp-reset').click()`);
  const dE2 = await defaultsBad();
  check('E2 reset restores documented defaults', dE2 === '', dE2);

  await evaluate(`document.querySelector('.exp-chips .chip[data-exp="2"]').click()`);
  const e3a = await state();
  await evaluate(`document.querySelector('#exp-next').click()`);
  const e3cap = await evaluate(`document.querySelector('#exp-caption').textContent`);
  check('E3: pins Jumanji with true-neighbour lines, reveal quotes FULL-dataset figures',
    e3a.pinned === 1 && e3a.dsName === 'full' && e3cap.includes('1.6%') &&
    e3cap.includes('51.9%') && e3cap.includes('40.7%'),
    `pinned=${e3a.pinned}`);
  // switching dataset mid-experiment must re-source the caption from the JSON
  await evaluate(`(() => { const r = document.querySelector('input[name="ds-input"][value="contentOnly"]'); r.checked = true; r.dispatchEvent(new Event('change')); })()`);
  const e3cap2 = await evaluate(`document.querySelector('#exp-caption').textContent`);
  check('E3 caption follows the active dataset (content-only figures after switch)',
    e3cap2.includes('1.4%') && e3cap2.includes('39.0%') && e3cap2.includes('29.0%'), e3cap2.slice(0, 80));
  await evaluate(`document.querySelector('#exp-reset').click()`);
  const dE3 = await defaultsBad();
  check('E3 reset restores documented defaults', dE3 === '', dE3);

  await evaluate(`document.querySelector('.exp-chips .chip[data-exp="3"]').click()`);
  const e4a = await state();
  await evaluate(`document.querySelector('#exp-next').click()`);
  const e4b = await state();
  const e4cap = await evaluate(`document.querySelector('#exp-caption').textContent`);
  check('E4: query first, dataset switch shows ranking vs membership delta',
    e4a.activeQuery === 0 && e4a.dsName === 'full' && e4b.dsName === 'contentOnly' &&
    /Of the top 8, 4 also appear/.test(e4cap) && /7 of the 8 slots changed occupant/.test(e4cap),
    `${e4a.activeQuery} -> ${e4b.dsName}`);
  await evaluate(`document.querySelector('#exp-reset').click()`);
  const dE4 = await defaultsBad();
  check('E4 reset restores documented defaults', dE4 === '', dE4);

  // ---- Phase E: uniform point size touches the SIZE buffer only ---------------------
  const uBase = await state();
  await evaluate(`document.querySelector('#opt-uniform').click()`);
  const uOn = await state();
  const uNote = await evaluate(`!document.querySelector('#uniform-note').hidden`);
  await evaluate(`document.querySelector('#opt-uniform').click()`);
  const uOff = await state();
  check('uniform point size: sizes change, positions/colours do not; note explains attenuation',
    uOn.sizeHash !== uBase.sizeHash && uOn.posHash === uBase.posHash &&
    uOn.colHash === uBase.colHash && uNote === true && uOff.sizeHash === uBase.sizeHash,
    `size=${uOn.sizeHash !== uBase.sizeHash} pos=${uOn.posHash === uBase.posHash} col=${uOn.colHash === uBase.colHash}`);

  // evidence shot: E2 mid-walkthrough — the two Action islands under the curated camera
  await evaluate(`document.querySelector('.exp-chips .chip[data-exp="1"]').click()`);
  // frame chips + caption panel + canvas top together
  await evaluate(`window.scrollTo({ top: document.getElementById('exp-strip').getBoundingClientRect().top + window.scrollY - 8, behavior: 'instant' })`);
  await sleep(900);
  const shotE2 = await send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(`${SCRATCH}/shot-exp2.png`, Buffer.from(shotE2.data, 'base64'));
  console.log('  info  screenshot → shot-exp2.png');
  await evaluate(`document.querySelector('#exp-reset').click()`);
  await sleep(200);

  // ---- screenshots as evidence ------------------------------------------------------
  for (const [mode, file] of [['genre', 'shot-genre.png'], ['style', 'shot-style.png']]) {
    await setMode(mode);
    // the universe section sits below the fold — bring the canvas into view first
    await evaluate(`document.querySelector('#space-canvas').scrollIntoView({ block: 'center', behavior: 'instant' })`);
    await sleep(400);
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    writeFileSync(`${SCRATCH}/${file}`, Buffer.from(shot.data, 'base64'));
    console.log(`  info  screenshot → ${file}`);
  }

  // ---- the debug hook is inert without ?debug=1 ------------------------------------
  await send('Page.navigate', { url: PLAIN });
  await new Promise((res) => {
    const fn = (msg) => { if (msg.method === 'Page.loadEventFired') { eventFns.delete(fn); res(); } };
    eventFns.add(fn);
    setTimeout(res, 15000);
  });
  await sleep(2500);
  const hookless = await evaluate(`typeof window.__viz`);
  check('debug hook inert without ?debug=1', hookless === 'undefined', hookless);
  const legendWorks = await evaluate(`document.querySelectorAll('#genre-legend > div').length > 0`);
  check('plain page still boots (genre legend populated)', legendWorks === true);

  // ---- responsive: compact mobile menu replaces (never removes) the nav -------------
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  await send('Page.navigate', { url: PLAIN });
  await new Promise((res) => {
    const fn = (msg) => { if (msg.method === 'Page.loadEventFired') { eventFns.delete(fn); res(); } };
    eventFns.add(fn);
    setTimeout(res, 15000);
  });
  await sleep(2000);
  const mobObj = JSON.parse(await evaluate(`(() => {
    const menu = document.querySelector('.topnav-menu');
    const sum = menu.querySelector('summary');
    sum.click();
    const open = menu.open;
    const links = document.querySelectorAll('.topnav-menu-nav a').length;
    const overflow = document.documentElement.scrollWidth > window.innerWidth + 1;
    sum.click();
    return JSON.stringify({
      menuShown: getComputedStyle(menu).display !== 'none',
      inlineNavHidden: getComputedStyle(document.querySelector('.topnav')).display === 'none',
      open, links, overflow,
    });
  })()`));
  check('mobile: compact menu shown, inline nav hidden, menu opens with 8 links',
    mobObj.menuShown && mobObj.inlineNavHidden && mobObj.open && mobObj.links === 8, JSON.stringify(mobObj));
  check('mobile: no horizontal overflow at 390px', mobObj.overflow === false);
  await send('Emulation.clearDeviceMetricsOverride');

  // ---- reduced motion: one static hero frame, no auto-rotate -------------------------
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await send('Page.navigate', { url: PAGE });
  await new Promise((res) => {
    const fn = (msg) => { if (msg.method === 'Page.loadEventFired') { eventFns.delete(fn); res(); } };
    eventFns.add(fn);
    setTimeout(res, 15000);
  });
  await sleep(2500);
  const rmObj = JSON.parse(await evaluate(`(async () => {
    const c = document.querySelector('#hero-cloud');
    const a = c.toDataURL();
    await new Promise((r) => setTimeout(r, 700));
    return JSON.stringify({ static: a === c.toDataURL(), autoRotate: window.__viz.state().autoRotate });
  })()`));
  check('reduced motion: hero cloud renders one static frame, auto-rotate off',
    rmObj.static === true && rmObj.autoRotate === false, JSON.stringify(rmObj));
  await send('Emulation.setEmulatedMedia', { features: [] });

  // ---- console cleanliness -----------------------------------------------------------
  check('no page exceptions / console errors during the whole run', errors.length === 0, errors.slice(0, 5).join(' | '));
  if (ignored.length) console.log(`  info  ignored ${ignored.length} favicon/network-noise log entries`);
} catch (err) {
  fail++;
  failures.push(`HARNESS ERROR: ${err.message}`);
  console.error('HARNESS ERROR:', err);
} finally {
  cleanup();
}

console.log(`\n${pass} passed, ${fail} failed`);
if (failures.length) { console.log('failures:'); for (const f of failures) console.log('  - ' + f); }
process.exit(fail ? 1 : 0);