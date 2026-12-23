// Interactive explainer for the movie-recommender repo.
// Everything reads from data/movies.json, produced by `dotnet run -- export-viz`.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const $ = (sel) => document.querySelector(sel);
const el = (tag, attrs = {}, parent) => {
  const n = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (parent) parent.appendChild(n);
  return n;
};
const fmt = (n) => n.toLocaleString('en-US');
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

// Genre palette — first genre of each movie decides its colour.
const GENRE_COLORS = {
  Action: '#fc8181', Adventure: '#f6ad55', Animation: '#f6e05e', Children: '#faf089',
  Comedy: '#68d391', Crime: '#b794f4', Documentary: '#a0aec0', Drama: '#63b3ed',
  Fantasy: '#d6bcfa', 'Film-Noir': '#718096', Horror: '#e53e3e', IMAX: '#cbd5e0',
  Musical: '#fbb6ce', Mystery: '#9f7aea', Romance: '#f687b3', 'Sci-Fi': '#4fd1c5',
  Thriller: '#ed8936', War: '#c05621', Western: '#d69e2e', '': '#718096',
};

const data = await fetch('data/movies.json', { cache: 'no-cache' }).then((r) => r.json());
const movies = data.movies;
// Genre-discovery benchmark: one fetch shared by §05 and the §04 experiments. A missing
// file degrades to placeholders instead of taking the whole page down with it.
const benchP = fetch('data/genre-discovery.json', { cache: 'no-cache' })
  .then((r) => r.json()).catch(() => null);
let bench = null;
benchP.then((b) => { bench = b; });
// Two embedding-input datasets share ONE movie metadata block; per-dataset geometry
// (PCA coords, neighbours, query rankings, explained variance) lives under data.datasets.
// Arrays there are global-indexed: a null entry = that movie has no vector in that
// dataset (e.g. no overview → no content-only embedding).
let dsName = 'full';
const ds = () => data.datasets[dsName];

// Each section is independent: a failure in one (e.g. no WebGL) must not take the rest down.
for (const init of [heroCloud, vectorSpace, resultsSection, embeddingDemo, distancePlayground, cosineMatrix]) {
  try { init(); } catch (err) { console.error(`${init.name} failed:`, err); }
}

// Compact mobile section menu: close it once a destination is chosen.
for (const a of document.querySelectorAll('.topnav-menu-nav a')) {
  a.addEventListener('click', () => { a.closest('details').open = false; });
}

// ---------------------------------------------------------------- hero point cloud
// Canvas 2D preview of the REAL exported coordinates (every stride-th movie that
// has a full-dataset vector), slowly rotating around the vertical axis. Deliberately
// not a second WebGL engine and not a decorative starfield: every dot is a movie.
// Suspends while the hero is outside the viewport; static frame under reduced motion.
function heroCloud() {
  const canvas = $('#hero-cloud');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const pca = data.datasets.full.pca;
  const stride = Math.max(1, Math.ceil(pca.length / 1100));
  const pts = [];
  for (let i = 0; i < pca.length; i += stride) {
    const p = pca[i];
    if (!p) continue;
    pts.push({ x: p[0], y: p[1], z: p[2], c: GENRE_COLORS[movies[i].g.split('|')[0] ?? ''] ?? '#718096' });
  }
  const dpr = Math.min(devicePixelRatio, 2);
  let w = 0, h = 0;
  const fit = () => {
    w = canvas.clientWidth; h = canvas.clientHeight;
    canvas.width = Math.max(1, Math.round(w * dpr));
    canvas.height = Math.max(1, Math.round(h * dpr));
  };
  fit();
  new ResizeObserver(fit).observe(canvas);
  const TILT = -0.42, FOV = 2.9, TAU = Math.PI * 2;
  const draw = (angle) => {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const ca = Math.cos(angle), sa = Math.sin(angle), ct = Math.cos(TILT), st = Math.sin(TILT);
    const cx = w / 2, cy = h / 2, scale = Math.min(w, h) * 0.42;
    for (const p of pts) {
      const x1 = p.x * ca + p.z * sa;
      const z1 = -p.x * sa + p.z * ca;
      const y1 = p.y * ct - z1 * st;
      const z2 = p.y * st + z1 * ct;
      const s = FOV / (FOV + z2); // mild perspective: nearer dots larger and brighter
      ctx.globalAlpha = 0.25 + 0.45 * s;
      ctx.fillStyle = p.c;
      ctx.beginPath();
      ctx.arc(cx + x1 * scale * s, cy + y1 * scale * s, 0.7 + 0.9 * s, 0, TAU);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  };
  if (reduceMotion) { draw(0.6); return; }
  let angle = 0.6, last = 0, running = true;
  const loop = (t) => {
    if (!running) return;
    if (last) angle += Math.min(0.1, (t - last) / 1000) * 0.12; // slow: a turn in ~52 s
    last = t;
    draw(angle);
    requestAnimationFrame(loop);
  };
  new IntersectionObserver((entries) => {
    const vis = entries[0].isIntersecting;
    if (vis && !running) { running = true; last = 0; requestAnimationFrame(loop); }
    else if (!vis) running = false;
  }, { threshold: 0 }).observe(canvas);
  requestAnimationFrame(loop);
}

// ---------------------------------------------------------------- 01 embedding demo
function embeddingDemo() {
  const pick = $('#embed-pick');
  const text = $('#embed-text');
  const bars = $('#embed-bars');
  const tail = $('#embed-tail');
  const flow = $('#embed-flow');

  for (const f of data.featured) {
    const o = document.createElement('option');
    o.value = f.i; o.textContent = `${movies[f.i].t} (${movies[f.i].y})`;
    pick.appendChild(o);
  }

  const maxAbs = Math.max(...data.featured.flatMap((f) => f.v.map(Math.abs)));
  const rects = Array.from({ length: data.dimensions }, (_, i) =>
    el('rect', { x: i, width: 1, y: 60, height: 0 }, bars));
  el('line', { x1: 0, x2: data.dimensions, y1: 60, y2: 60, stroke: '#273043', 'stroke-width': 0.5 }, bars);

  // Little animated "model" between text and vector.
  flow.innerHTML = `
    <defs><marker id="arr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M0 0 L10 5 L0 10 z" fill="#7c9cff"/></marker></defs>
    <line x1="0" y1="100" x2="30" y2="100" stroke="#7c9cff" stroke-width="2" marker-end="url(#arr)"/>
    <rect x="32" y="60" width="56" height="80" rx="10" fill="#1b2232" stroke="#7c9cff"/>
    <text x="60" y="92" fill="#e6e9f0" font-size="9" text-anchor="middle" font-family="monospace">embedding</text>
    <text x="60" y="104" fill="#e6e9f0" font-size="9" text-anchor="middle" font-family="monospace">model</text>
    <text x="60" y="122" fill="#8b94a7" font-size="7" text-anchor="middle">${data.model}</text>
    <line x1="90" y1="100" x2="118" y2="100" stroke="#7c9cff" stroke-width="2" marker-end="url(#arr)"/>
    <g id="flow-dots"></g>`;
  const dotsG = flow.querySelector('#flow-dots');
  const flowDots = Array.from({ length: 4 }, (_, i) => el('circle', { r: 2.5, cy: 100, fill: '#4fd1c5' }, dotsG));
  if (!reduceMotion) {
    let t0 = performance.now();
    const anim = (t) => {
      const p = ((t - t0) / 1800) % 1;
      flowDots.forEach((d, i) => {
        const q = (p + i / 4) % 1;
        d.setAttribute('cx', q * 120);
        d.setAttribute('opacity', q > 0.27 && q < 0.73 ? 0 : 1);
      });
      requestAnimationFrame(anim);
    };
    requestAnimationFrame(anim);
  }

  const show = (idx) => {
    const f = data.featured.find((f) => f.i === idx);
    const txt = f.txt ?? '';
    const pfx = 'search_document: ';
    text.innerHTML = txt.startsWith(pfx)
      ? `<span class="pfx">${pfx}</span>${escapeHtml(txt.slice(pfx.length))}`
      : escapeHtml(txt);
    f.v.forEach((v, i) => {
      const h = Math.abs(v) / maxAbs * 58;
      rects[i].setAttribute('height', h);
      rects[i].setAttribute('y', v >= 0 ? 60 - h : 60);
      rects[i].setAttribute('fill', v >= 0 ? '#7c9cff' : '#4fd1c5');
    });
    tail.textContent = `[${f.v.slice(0, 8).map((v) => v.toFixed(4)).join(', ')}, … ${f.v.length - 8} more]`;
  };
  pick.addEventListener('change', () => show(+pick.value));
  show(data.featured[0].i);

}

// ---------------------------------------------------------------- 02 three.js space
function vectorSpace() {
  const host = $('#space-canvas');
  const tooltip = $('#space-tooltip');
  document.querySelectorAll('[data-src-tm]').forEach((e) => { e.textContent = fmt(data.count); });
  // Source record panel: one recognisable TMDB row, overwritten from the live export.
  const tmEx = movies.find((m) => m.t === 'Game of Thrones') ?? movies.find((m) => m.ty === 'tv') ?? movies[0];
  const srcFill = {
    'tm-t': `${tmEx.t} (${tmEx.y}) · ${tmEx.ty === 'tv' ? 'series' : 'movie'}`,
    'tm-v': `${fmt(tmEx.n)} voters · average ${((tmEx.r ?? 0) * 2).toFixed(1)}/10`,
    'tm-s': `AvgRating ${(tmEx.r ?? 0).toFixed(2)} · VoteCount ${fmt(tmEx.n)}`,
    'tm-o': `“${(tmEx.o ?? '').split('.')[0]}…”`,
  };
  for (const [k, v] of Object.entries(srcFill)) {
    document.querySelectorAll(`[data-${k}]`).forEach((e) => { e.textContent = v; });
  }
  document.querySelectorAll('[data-count]').forEach((e) => { e.textContent = fmt(data.count); });
  document.querySelectorAll('[data-dims]').forEach((e) => { e.textContent = fmt(data.dimensions); });
  // #space-count and #space-var follow the ACTIVE dataset — set by applyDataset below.

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, 1, 0.01, 100);
  camera.position.set(0, 0.6, 3.2);
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  } catch {
    $('#space-loading').textContent = 'WebGL is not available in this browser, so the 3-D view cannot be shown.';
    return;
  }
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  host.appendChild(renderer.domElement);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true; controls.autoRotate = !reduceMotion; controls.autoRotateSpeed = 0.6;
  controls.minDistance = 1.2; controls.maxDistance = 6;

  // Points. One position slot per movie (global-indexed); the INDEX buffer holds only
  // the movies present in the active dataset, so absent movies are never drawn and
  // never hit by the raycaster. three.js Points.raycast resolves hits through the
  // index buffer and reports the VERTEX index — the global movie index — as hit.index,
  // so hover/pin keep working unchanged when datasets are swapped.
  const n = movies.length;
  const pos = new Float32Array(n * 3);
  const col = new Float32Array(n * 3);
  const size = new Float32Array(n);
  const tmp = new THREE.Color();
  // Per-dataset membership + genre counts (metadata is shared; membership differs:
  // content-only has no vector for movies without an overview).
  const presentOf = {}, genreCountOf = {};
  for (const [name, d] of Object.entries(data.datasets)) {
    const pres = new Uint8Array(n);
    const gc = {};
    d.pca.forEach((p, i) => {
      if (!p) return;
      pres[i] = 1;
      const g = movies[i].g.split('|')[0] ?? '';
      gc[g] = (gc[g] ?? 0) + 1;
    });
    presentOf[name] = pres;
    genreCountOf[name] = gc;
  }
  movies.forEach((m, i) => {
    // Point size encodes rating count — independent of the colour mode, preserved.
    size[i] = 0.012 + Math.min(m.n, 300) / 300 * 0.03;
  });
  const baseSize = size.slice();
  const glow = new Float32Array(n); // per-point luminous-halo intensity, 0..1
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
  geo.setAttribute('aGlow', new THREE.BufferAttribute(glow, 1));
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { uScale: { value: 1 } },
    vertexShader: `
      attribute float aSize; attribute float aGlow; attribute vec3 color;
      varying vec3 vColor; varying float vGlow; uniform float uScale;
      void main() { vColor = color; vGlow = aGlow;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_PointSize = aSize * uScale * (300.0 / -mv.z);
        gl_Position = projectionMatrix * mv; }`,
    fragmentShader: `
      varying vec3 vColor; varying float vGlow;
      void main() {
        float d = length(gl_PointCoord - 0.5);
        if (d > 0.5) discard;
        float core = smoothstep(0.5, 0.25, d);        // the point itself
        float halo = smoothstep(0.5, 0.0, d) * vGlow; // soft luminous aura (matched points)
        float a = core * 0.9 + halo * 0.35;
        vec3 c = vColor * (1.0 + vGlow * 0.55);       // brightness boost
        gl_FragColor = vec4(c, clamp(a, 0.0, 1.0));
      }`,
  });
  const points = new THREE.Points(geo, mat);
  scene.add(points);

  // Faint axes box so the projection has a frame of reference.
  const box = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(2.1, 2.1, 2.1)),
    new THREE.LineBasicMaterial({ color: 0x273043, transparent: true, opacity: 0.6 }));
  scene.add(box);

  // Highlight lines (neighbours) and query marker. Lines use additive blending so
  // they read as light against the dense point cloud; buffers are allocated once per
  // connection set and then mutated in place (no per-frame allocation).
  const lineGeo = new THREE.BufferGeometry();
  const lineMat = new THREE.LineBasicMaterial({ color: 0x6fe3d6, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false });
  const lines = new THREE.LineSegments(lineGeo, lineMat);
  lines.frustumCulled = false;
  scene.add(lines);
  // Travelling pulses: a tiny Points cloud (2 per connection) running origin → match.
  const PULSES_PER_LINE = 2;
  const pulseGeo = new THREE.BufferGeometry();
  const pulses = new THREE.Points(pulseGeo, new THREE.PointsMaterial({
    color: 0xc9fbf2, size: 4.5, sizeAttenuation: false, transparent: true, opacity: 0.85,
    blending: THREE.AdditiveBlending, depthWrite: false }));
  pulses.frustumCulled = false; pulses.visible = false;
  scene.add(pulses);
  // Connection-set animation state (wall-clock timed, frame-rate independent).
  let lineFrom = null, lineTo = null, lineCount = 0, lineGrowStart = 0;
  const LINE_GROW_MS = 700, PULSE_PERIOD_MS = 1600;
  const easeOut = (t) => 1 - (1 - t) * (1 - t);
  const marker = new THREE.Mesh(new THREE.OctahedronGeometry(0.035), new THREE.MeshBasicMaterial({ color: 0xf6e05e }));
  marker.visible = false; scene.add(marker);
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.035, 0.045, 32), new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide }));
  ring.visible = false; scene.add(ring);

  // Legend + genre filters. Swatches kept as references so the colour toggle can
  // neutralise them. Rebuilt on every dataset switch: counts cover only the movies
  // present in the ACTIVE dataset; genre names and colours are identical between
  // datasets. Clicking a row toggles that genre's point visibility — enforced by
  // the index buffer, so hidden points are neither drawn nor raycast.
  const NEUTRAL_CSS = '#eef3ff'; // luminous white used when genre colours are hidden
  const legend = $('#genre-legend');
  const legendSwatches = [];
  const showAllBtn = $('#genre-showall');       // list-length expander (top 12 ↔ all)
  const hideAllBtn = $('#genre-hideall');       // bulk visibility: hide every genre
  const showVisBtn = $('#genre-showall-vis');   // bulk visibility: restore every genre
  const hiddenGenres = new Set();
  let legendAll = false; // "Browse all" expands past the top 12
  const genreOf = (i) => movies[i].g.split('|')[0] ?? '';
  // Index buffer = movies present in the active dataset AND not hidden via the legend.
  const rebuildIndex = () => {
    const pres = presentOf[dsName];
    const idx = [];
    for (let i = 0; i < n; i++) if (pres[i] && !hiddenGenres.has(genreOf(i))) idx.push(i);
    geo.setIndex(new THREE.BufferAttribute(new Uint32Array(idx), 1));
  };
  const buildLegend = (counts) => {
    legend.innerHTML = '';
    legendSwatches.length = 0;
    const colorsOn = colorMode === 'genre'; // genre swatches stay neutral in other modes
    const entries = Object.entries(counts).sort((a, b) => b[1] - a[1]);
    showAllBtn.hidden = entries.length <= 12;
    showAllBtn.textContent = legendAll ? 'Show top 12' : `Browse all ${entries.length} genres`;
    (legendAll ? entries : entries.slice(0, 12)).forEach(([g, c]) => {
      const d = document.createElement('div');
      const hidden = hiddenGenres.has(g);
      d.innerHTML = `<i data-color="${GENRE_COLORS[g] ?? '#718096'}"></i><span class="g-name">${g || 'none'}</span><span class="muted">${c}</span>`;
      const sw = d.querySelector('i');
      sw.dataset.hidden = hidden ? '1' : '';
      sw.style.background = hidden ? 'transparent' : (colorsOn ? sw.dataset.color : NEUTRAL_CSS);
      d.classList.toggle('off', hidden);
      d.title = hidden ? `Show ${g || 'untitled'} points` : `Hide ${g || 'untitled'} points`;
      d.addEventListener('click', () => {
        if (hiddenGenres.has(g)) hiddenGenres.delete(g); else hiddenGenres.add(g);
        rebuildIndex();
        buildLegend(counts);
        buildModeLegend(); // visible population changed → refresh the active mode's counts
      });
      legendSwatches.push(sw);
      legend.appendChild(d);
    });
  };
  showAllBtn.onclick = () => { legendAll = !legendAll; buildLegend(genreCountOf[dsName]); };
  // Bulk visibility: "Hide all" empties the cloud so the user can pick one or two
  // genres to inspect (clicking rows re-adds them); "Show all" restores everything.
  hideAllBtn.onclick = () => {
    Object.keys(genreCountOf[dsName]).forEach((g) => hiddenGenres.add(g));
    rebuildIndex();
    buildLegend(genreCountOf[dsName]);
    buildModeLegend();
  };
  showVisBtn.onclick = () => {
    hiddenGenres.clear();
    rebuildIndex();
    buildLegend(genreCountOf[dsName]);
    buildModeLegend();
  };

  // Colour-mode crossfade state. colorMix animates between the frozen "from" base
  // colours (colFrom) and the active mode's target buffer (colTo); wall-clock timed
  // (not per-frame increments) so the 800 ms fade is frame-rate independent.
  // Positions, camera and PCA data are never touched here.
  const tmpC = new THREE.Color(NEUTRAL_CSS);
  const NEUTRAL = [tmpC.r, tmpC.g, tmpC.b];
  const COLOR_ANIM_MS = 800;
  // colorAnimating gates the render-loop blend explicitly: both directions of a mode
  // change blend 0→1, so a value comparison (old !== target) would never fire.
  let colorMix = 1, colorMixFrom = 1, colorMixTarget = 1, colorMixStart = 0, colorAnimating = false;

  // ---- colour modes -------------------------------------------------------------
  // Colour MEANING is a global constant: every movie gets the same colour for a
  // given attribute value in every dataset and under any genre filter. Filtering
  // changes visibility and legend counts only — never the colour mapping.
  const MODE_LABELS = {
    genre: 'Genre', type: 'Media type', decade: 'Release decade',
    popularity: 'Popularity (votes)', none: 'None',
  };
  const TYPE_COLORS = { movie: '#63b3ed', tv: '#f6ad55' };
  const TYPE_LABELS = { movie: 'Movie', tv: 'TV series' };
  const DECADE_UNKNOWN = '#3a4150';
  // Viridis anchors (perceptually ordered dark-purple → yellow). Shared by the
  // continuous colour modes and the legend gradient bars — one source of truth.
  const VIRIDIS = ['#440154', '#482878', '#3e4a89', '#31688e', '#26828e', '#1f9e89', '#35b779', '#6ece58', '#b5de2b', '#fde725'];
  const rgbOf = (hex) => { tmp.set(hex); return [tmp.r, tmp.g, tmp.b]; };
  const viridisRGB = (t) => {
    const x = Math.min(1, Math.max(0, t)) * (VIRIDIS.length - 1);
    const k = Math.min(VIRIDIS.length - 2, Math.floor(x));
    const f = x - k;
    const a = rgbOf(VIRIDIS[k]), b = rgbOf(VIRIDIS[k + 1]);
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
  };
  const viridisCSS = () => `linear-gradient(90deg, ${VIRIDIS.join(', ')})`;

  // Popularity: mid-rank percentile of the vote count over the complete reference
  // population (every movie in movies.json), computed once and never redefined.
  const popPct = new Float32Array(n).fill(-1);
  {
    const sorted = movies.map((m) => m.n ?? 0).sort((a, b) => a - b);
    const total = sorted.length;
    for (let i = 0; i < n; i++) {
      const c = movies[i].n ?? 0;
      let lo = 0, hi = total; // first index with sorted[lo] >= c
      while (lo < hi) { const mid = (lo + hi) >> 1; if (sorted[mid] < c) lo = mid + 1; else hi = mid; }
      const less = lo;
      hi = total;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (sorted[mid] <= c) lo = mid + 1; else hi = mid; }
      popPct[i] = (less + 0.5 * (lo - less)) / total; // ties share the mid-rank
    }
  }

  // Decade palette: chronological cool→warm ramp spanning the decades present in
  // the COMPLETE movie list (not per dataset), so a decade keeps its colour across
  // dataset switches and filters. Unknown year gets its own grey.
  const decadeColors = {};
  {
    const decades = [...new Set(movies.filter((m) => m.y).map((m) => Math.floor(m.y / 10) * 10))].sort((a, b) => a - b);
    decades.forEach((d, k) => { decadeColors[d] = viridisRGB(decades.length > 1 ? k / (decades.length - 1) : 0); });
  }

  // One precomputed RGB buffer per mode, built once — switching modes is a buffer
  // swap, never a recalculation, and nothing allocates per frame.
  const modeBuffers = {};
  {
    const mk = () => new Float32Array(n * 3);
    const genre = mk(), type = mk(), decade = mk(), popularity = mk(), none = mk();
    for (let i = 0; i < n; i++) {
      const m = movies[i];
      const i3 = i * 3;
      const put = (buf, rgb) => { buf[i3] = rgb[0]; buf[i3 + 1] = rgb[1]; buf[i3 + 2] = rgb[2]; };
      put(genre, rgbOf(GENRE_COLORS[m.g.split('|')[0] ?? ''] ?? '#718096'));
      put(type, rgbOf(TYPE_COLORS[m.ty] ?? '#718096'));
      const dec = m.y ? Math.floor(m.y / 10) * 10 : null;
      put(decade, dec != null && decadeColors[dec] ? decadeColors[dec] : rgbOf(DECADE_UNKNOWN));
      put(popularity, popPct[i] >= 0 ? viridisRGB(popPct[i]) : rgbOf('#718096'));
      put(none, NEUTRAL);
    }
    Object.assign(modeBuffers, { genre, type, decade, popularity, none });
  }
  const colFrom = new Float32Array(n * 3);
  const colTo = new Float32Array(n * 3);
  colFrom.set(modeBuffers.genre);
  colTo.set(modeBuffers.genre);
  col.set(colTo);
  let colorMode = 'genre';

  // ---- dynamic legend + mode switching -------------------------------------------
  // The genre legend stays the filter UI (its swatches go neutral in other modes);
  // this block describes ONLY the active mode and never duplicates the genre legend.
  const modeLegend = $('#color-legend');
  const visibleIdx = () => {
    const pres = presentOf[dsName];
    const out = [];
    for (let i = 0; i < n; i++) if (pres[i] && !hiddenGenres.has(genreOf(i))) out.push(i);
    return out;
  };
  const rgbCSS = (rgb) => `rgb(${Math.round(rgb[0] * 255)},${Math.round(rgb[1] * 255)},${Math.round(rgb[2] * 255)})`;
  const buildModeLegend = () => {
    // Genre has its own legend (the filter); "None" has nothing to legend — the
    // tooltip states the neutral colouring. Neither duplicates this block.
    if (colorMode === 'genre' || colorMode === 'none') { modeLegend.hidden = true; modeLegend.innerHTML = ''; return; }
    modeLegend.hidden = false;
    const vis = visibleIdx();
    const row = (color, label, count) =>
      `<div class="ml-row"><i style="background:${color}"></i><span>${label}</span><span class="ml-count">${count == null ? '' : fmt(count)}</span></div>`;
    let html = `<label>${MODE_LABELS[colorMode]}</label>`;
    if (colorMode === 'type') {
      const counts = {};
      vis.forEach((i) => { counts[movies[i].ty] = (counts[movies[i].ty] ?? 0) + 1; });
      html += `<div class="mode-legend">${['movie', 'tv'].map((k) => row(TYPE_COLORS[k], TYPE_LABELS[k], counts[k] ?? 0)).join('')}</div>`;
    } else if (colorMode === 'decade') {
      const counts = {};
      let unknown = 0;
      vis.forEach((i) => {
        const y = movies[i].y;
        if (y) { const d = Math.floor(y / 10) * 10; counts[d] = (counts[d] ?? 0) + 1; } else unknown++;
      });
      const decades = Object.keys(counts).map(Number).sort((a, b) => a - b);
      html += `<div class="mode-legend cols2">${decades.map((d) => row(rgbCSS(decadeColors[d]), `${d}s`, counts[d])).join('')}`
        + `${unknown ? row(DECADE_UNKNOWN, 'unknown', unknown) : ''}</div>`;
    } else if (colorMode === 'popularity') {
      const grad = viridisCSS();
      html += `<div class="grad-bar" style="background:${grad}"></div>
        <div class="grad-labels"><span>0th</span><span>50th</span><span>100th</span></div>
        <div class="mode-note">Percentile of the vote count within the complete catalogue (${fmt(n)} titles). The scale is fixed: a movie's percentile — and colour — never changes with dataset or filter.</div>`;
    }
    modeLegend.innerHTML = html;
  };
  const setColorMode = (mode) => {
    colorMode = mode;
    // Freeze the currently displayed base colours as the crossfade origin, so
    // mid-animation flips stay smooth (same semantics as the old toggle).
    for (let j = 0; j < colFrom.length; j++) colFrom[j] += (colTo[j] - colFrom[j]) * colorMix;
    colTo.set(modeBuffers[mode]);
    colorMixFrom = 0; colorMixTarget = 1; colorMixStart = performance.now();
    if (reduceMotion) { colorMix = 1; colorAnimating = false; }
    else { colorMix = 0; colorAnimating = true; } // first frame shows colFrom (the frozen current colours)
    applyPointColors();
    syncPanelChips();
    legendSwatches.forEach((sw) => { sw.style.background = sw.dataset.hidden ? 'transparent' : (colorMode === 'genre' ? sw.dataset.color : NEUTRAL_CSS); });
    buildModeLegend();
    // Keep an open movie's detail panel in sync with the new attribute (in place —
    // re-running pin() would clear query/search state).
    const pinAttr = $('#pinned [data-pinattr]');
    if (pinned >= 0 && pinAttr) {
      pinAttr.textContent = colorMode === 'none' ? 'Colouring: none — neutral'
        : `Colour by ${MODE_LABELS[colorMode]}: ${colourAttrValue(pinned)}`;
    }
    // refresh an open tooltip too — it is only rewritten by the render loop on hover change
    if (hovered >= 0) renderTooltip(hovered);
  };

  // Interaction state
  let hovered = -1, pinned = -1, activeQuery = -1;
  let searchHits = new Set();
  let focusIdx = -1;        // point highlighted because a results row is hovered
  let returnToQuery = -1;   // query to offer "back to results" after pinning from the panel
  let panelChips = [];      // genre chips in the results panel (neutralised with the colour toggle)
  const raycaster = new THREE.Raycaster();
  raycaster.params.Points.threshold = 0.03;
  const mouse = new THREE.Vector2(2, 2);

  // Write the segment buffer for growth parameter t (0 = at origin, 1 = full reach).
  // Mutates the existing attribute array — called per frame only while growing.
  const updateLines = (t) => {
    const attr = lineGeo.attributes.position;
    if (!attr || !lineFrom) return;
    const arr = attr.array, e = easeOut(Math.max(0, Math.min(1, t)));
    for (let k = 0; k < lineCount; k++) {
      arr[k * 6] = lineFrom[0]; arr[k * 6 + 1] = lineFrom[1]; arr[k * 6 + 2] = lineFrom[2];
      arr[k * 6 + 3] = lineFrom[0] + (lineTo[k * 3] - lineFrom[0]) * e;
      arr[k * 6 + 4] = lineFrom[1] + (lineTo[k * 3 + 1] - lineFrom[1]) * e;
      arr[k * 6 + 5] = lineFrom[2] + (lineTo[k * 3 + 2] - lineFrom[2]) * e;
    }
    attr.needsUpdate = true;
    lineGeo.computeBoundingSphere();
  };
  // Pulses travel origin → match on a loop; staggered per connection so they twinkle.
  const updatePulses = (now) => {
    const attr = pulseGeo.attributes.position;
    if (!attr || !lineFrom) return;
    const arr = attr.array;
    for (let k = 0; k < lineCount; k++)
      for (let p = 0; p < PULSES_PER_LINE; p++) {
        const idx = (k * PULSES_PER_LINE + p) * 3;
        const t = (now / PULSE_PERIOD_MS + p / PULSES_PER_LINE + k * 0.13) % 1;
        arr[idx] = lineFrom[0] + (lineTo[k * 3] - lineFrom[0]) * t;
        arr[idx + 1] = lineFrom[1] + (lineTo[k * 3 + 1] - lineFrom[1]) * t;
        arr[idx + 2] = lineFrom[2] + (lineTo[k * 3 + 2] - lineFrom[2]) * t;
      }
    attr.needsUpdate = true;
  };
  const setLines = (from, toIdx) => {
    lineCount = toIdx.length;
    lineFrom = new Float32Array(from);
    lineTo = new Float32Array(lineCount * 3);
    toIdx.forEach((j, k) => lineTo.set(ds().pca[j], k * 3));
    lineGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(lineCount * 6), 3));
    const pulseCount = reduceMotion ? 0 : lineCount * PULSES_PER_LINE;
    pulseGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pulseCount * 3), 3));
    pulses.visible = false; // appears once the grow animation finishes
    lineGrowStart = performance.now();
    if (reduceMotion) updateLines(1); else updateLines(0);
  };
  const clearConnections = () => {
    lineFrom = null; lineTo = null; lineCount = 0;
    lineGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(0), 3));
    pulses.visible = false;
  };
  // Highlight bookkeeping: which points are "matched" (search hits, pinned movie +
  // its neighbours, active query's top-8) and whether unrelated points should dim.
  // Rebuilt only on state changes — never per frame.
  const highlightSet = new Set();
  let dimActive = false;
  const refreshHighlights = () => {
    highlightSet.clear();
    const searching = searchHits.size > 0;
    dimActive = searching || ($('#opt-dim').checked && (pinned >= 0 || activeQuery >= 0));
    searchHits.forEach((i) => highlightSet.add(i));
    if (pinned >= 0) { highlightSet.add(pinned); ds().nn[pinned].forEach((j) => highlightSet.add(j)); }
    if (activeQuery >= 0) ds().queries[activeQuery].top.forEach((t) => highlightSet.add(t.i));
  };
  // Writes the color/size buffers in place (no allocation). colour = mix(colFrom,
  // colTo, colorMix) × dim factor, so any mode change crossfades without moving
  // anything — positions, sizes and glow are untouched by the colour machinery.
  const applyPointColors = () => {
    for (let i = 0; i < n; i++) {
      const i3 = i * 3;
      const hl = highlightSet.has(i);
      // Unrelated points are dimmed hard (hue kept, so context remains) while matched
      // points get a size boost + halo, staying legible inside dense regions.
      const f = dimActive && !hl ? 0.09 : 1;
      col[i3] = (colFrom[i3] + (colTo[i3] - colFrom[i3]) * colorMix) * f;
      col[i3 + 1] = (colFrom[i3 + 1] + (colTo[i3 + 1] - colFrom[i3 + 1]) * colorMix) * f;
      col[i3 + 2] = (colFrom[i3 + 2] + (colTo[i3 + 2] - colFrom[i3 + 2]) * colorMix) * f;
      const foc = i === focusIdx; // hovered results row → glow its 3-D point
      const bs = uniformSize ? UNIFORM_BASE : baseSize[i];
      size[i] = hl ? bs * 2.0 : (foc ? bs * 1.6 : bs);
      glow[i] = hl ? 1 : (foc ? 0.9 : (i === hovered ? 0.45 : 0));
    }
    geo.attributes.color.needsUpdate = true;
    geo.attributes.aSize.needsUpdate = true;
    geo.attributes.aGlow.needsUpdate = true;
  };
  const recolor = () => {
    refreshHighlights(); applyPointColors();
    // The exploration hint shows only while neither results nor selected movie is open.
    $('#explore-hint').hidden = !$('#results-block').hidden || !$('#pinned-block').hidden;
  };
  // Results-panel genre chips follow the colour MODE (names always stay as text):
  // genre colours only while Genre is the active attribute, neutral otherwise.
  const syncPanelChips = () => panelChips.forEach((c) => { c.style.background = colorMode === 'genre' ? c.dataset.color : NEUTRAL_CSS; });
  // The active colouring attribute's value for one movie (tooltip + selected-movie
  // details). Pure presentation — never feeds back into the colour buffers.
  const colourAttrValue = (i) => {
    const m = movies[i];
    switch (colorMode) {
      case 'genre': return m.g.split('|')[0] || 'none';
      case 'type': return TYPE_LABELS[m.ty] ?? m.ty;
      case 'decade': return m.y ? `${Math.floor(m.y / 10) * 10}s` : 'unknown';
      case 'popularity': {
        const p = popPct[i];
        if (p < 0) return 'unavailable';
        const pct = Math.round(p * 100);
        const teens = pct % 100 >= 11 && pct % 100 <= 13;
        const suffix = teens ? 'th' : (['th', 'st', 'nd', 'rd'][pct % 10] ?? 'th');
        return `${pct}${suffix} percentile of vote counts`;
      }
      default: return '—';
    }
  };
  const pin = (i, fromQuery = -1) => {
    pinned = i; returnToQuery = fromQuery;
    if (fromQuery < 0) {
      activeQuery = -1;
      document.querySelectorAll('#query-list button').forEach((b) => b.classList.remove('active'));
    }
    marker.visible = false;
    $('#results-block').hidden = true;
    if (i < 0) { clearConnections(); ring.visible = false; $('#pinned-block').hidden = true; recolor(); return; }
    const m = movies[i];
    const d = ds();
    setLines(d.pca[i], d.nn[i]);
    ring.position.set(...d.pca[i]); ring.visible = true; ring.lookAt(camera.position);
    $('#pinned-block').hidden = false;
    $('#pinned').innerHTML = `<b>${escapeHtml(m.t)}${m.y ? ` (${m.y})` : ''}</b><span class="muted small">${m.g.replaceAll('|', ' · ')}</span>
      <p class="muted small" data-pinattr style="margin:.3rem 0">${colorMode === 'none' ? 'Colouring: none — neutral' : `Colour by ${MODE_LABELS[colorMode]}: ${escapeHtml(colourAttrValue(i))}`}</p>
      <p class="muted small" style="margin:.3rem 0">Nearest in ${data.dimensions}-D:</p>
      <ol>${d.nn[i].map((j) => `<li>${escapeHtml(movies[j].t)} <span class="muted">(${movies[j].y})</span></li>`).join('')}</ol>
      <div class="pin-btns">
        <button class="btn" id="unpin">clear</button>
        ${fromQuery >= 0 ? '<button class="btn ghost" id="backq">← back to results</button>' : ''}
      </div>`;
    $('#unpin').onclick = () => pin(-1);
    if (fromQuery >= 0) $('#backq').onclick = () => runQuery(fromQuery);
    recolor();
  };
  const runQuery = (qi) => {
    pinned = -1; returnToQuery = -1; ring.visible = false; $('#pinned-block').hidden = true;
    activeQuery = qi;
    document.querySelectorAll('#query-list button').forEach((b, k) => b.classList.toggle('active', k === qi));
    const q = ds().queries[qi];
    qPrev.textContent = q.text; // preview tracks the ACTIVE query, not the last hover
    marker.position.set(...q.pos); marker.visible = true;
    setLines(q.pos, q.top.map((t) => t.i));
    // Ranked results panel. Similarities come from the exported *full-dimensional*
    // (1998-d) cosine search: similarity = 1 − distance. A similarity score, not a
    // probability — it is not bounded by any event semantics and can be negative.
    $('#results-block').hidden = false;
    $('#results-sub').textContent = `“${q.text}”`;
    const list = $('#results-list');
    list.innerHTML = '';
    panelChips = [];
    q.top.forEach((t, k) => {
      const m = movies[t.i];
      const sim = 1 - t.dist;
      const g = m.g.split('|')[0] ?? '';
      const row = document.createElement('div');
      row.className = 'row';
      row.innerHTML = `
        <div class="r-head">
          <span class="rank">${k + 1}</span>
          <span class="title">${escapeHtml(m.t)}${m.y ? ` <span class="muted">(${m.y})</span>` : ''}</span>
          <span class="sim" title="cosine similarity = 1 − cosine distance">${sim.toFixed(4)}</span>
        </div>
        <div class="r-genres"><i class="gchip" data-color="${GENRE_COLORS[g] ?? '#718096'}"></i>${m.g.replaceAll('|', ' · ')}</div>
        <div class="bar"><i style="width:${(sim * 100).toFixed(1)}%"></i></div>`;
      row.addEventListener('mouseenter', () => { focusIdx = t.i; applyPointColors(); });
      row.addEventListener('mouseleave', () => { focusIdx = -1; applyPointColors(); });
      row.addEventListener('click', () => pin(t.i, qi));
      list.appendChild(row);
      panelChips.push(row.querySelector('.gchip'));
    });
    syncPanelChips();
    recolor();
  };
  $('#results-close').addEventListener('click', () => pin(-1));

  const ql = $('#query-list');
  // Compact labels for the precomputed example queries. The full query text is
  // preserved and shown on hover / keyboard focus / activation (title + aria-label
  // + the results panel); anything unknown falls back to a truncated version.
  const Q_SHORT = {
    'a lonely robot left on an abandoned Earth falls in love': 'Lonely robot',
    'hackers discover reality is a computer simulation': 'Simulated reality',
    'a heist crew pulls one last job and it goes wrong': 'Heist',
    'coming-of-age summer romance in a small town': 'Summer romance',
    'space opera with a rebellion fighting an evil empire': 'Space rebellion',
    'serial killer hunted by an FBI profiler': 'FBI profiler',
  };
  const qPrev = $('#query-preview');
  // The preview shows the hovered/focused query, but when the pointer leaves or
  // focus blurs it must fall back to the ACTIVE query (or the idle hint) — never
  // keep stale hover text. activeQuery is -1 when no example is selected.
  const PREVIEW_IDLE = 'Hover or focus an example to read the full query.';
  const restorePreview = () => { qPrev.textContent = activeQuery >= 0 ? ds().queries[activeQuery].text : PREVIEW_IDLE; };
  // Query texts are identical between datasets (same model, same input text), so the
  // buttons are built once; runQuery re-reads the ACTIVE dataset's rankings on click.
  ds().queries.forEach((q, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = Q_SHORT[q.text] ?? `${q.text.split(' ').slice(0, 2).join(' ')}…`;
    b.title = q.text;
    b.setAttribute('aria-label', q.text);
    const preview = () => { qPrev.textContent = q.text; };
    b.addEventListener('mouseenter', preview);
    b.addEventListener('focus', preview);
    b.addEventListener('mouseleave', restorePreview);
    b.addEventListener('blur', restorePreview);
    b.onclick = () => runQuery(i);
    ql.appendChild(b);
  });
  $('#opt-spin').addEventListener('change', (e) => (controls.autoRotate = e.target.checked));
  // Optional uniform point size: rewrites the SIZE buffer only. Positions, colours,
  // filtering, search and selection are untouched, and highlights keep their size
  // boost. Perspective attenuation (nearer points render larger) stays on by design.
  const uniformChk = $('#opt-uniform'), uniformNote = $('#uniform-note');
  let uniformSize = false;
  const UNIFORM_BASE = 0.027; // midpoint of the rating-count size range 0.012–0.042
  uniformChk.addEventListener('change', () => {
    uniformSize = uniformChk.checked;
    uniformNote.hidden = !uniformSize;
    applyPointColors();
  });
  $('#opt-dim').addEventListener('change', recolor);
  const colorSel = $('#opt-colorby');
  colorSel.addEventListener('change', () => setColorMode(colorSel.value));

  // Title search: highlights matches (dims the rest) and lists the best ones.
  const norm = (s) => s.normalize('NFD').replace(/\p{M}/g, '').toLowerCase();
  const titles = movies.map((m) => norm(m.t));
  const searchInput = $('#space-search'), searchStatus = $('#search-status'), searchResults = $('#search-results'), searchClear = $('#search-clear');
  const runSearch = () => {
    const q = norm(searchInput.value.trim());
    searchResults.innerHTML = '';
    if (q.length < 2) {
      searchHits = new Set(); searchStatus.textContent = '';
      recolor(); return;
    }
    const found = [];
    const pres = presentOf[dsName]; // search only titles the active dataset actually has
    for (let i = 0; i < n; i++) if (pres[i] && titles[i].includes(q)) found.push(i);
    found.sort((a, b) => (titles[b].startsWith(q) - titles[a].startsWith(q)) || movies[b].n - movies[a].n);
    searchHits = new Set(found);
    searchStatus.textContent = found.length ? `${fmt(found.length)} match${found.length === 1 ? '' : 'es'}` : 'no matches';
    found.slice(0, 8).forEach((i) => {
      const b = document.createElement('button');
      b.innerHTML = `${escapeHtml(movies[i].t)} <span class="muted">(${movies[i].y ?? '–'})</span>${movies[i].ty === 'tv' ? ' <span class="muted">TV</span>' : ''}`;
      b.onclick = () => pin(i);
      searchResults.appendChild(b);
    });
    recolor();
  };
  let searchTimer;
  searchInput.addEventListener('input', () => { searchClear.hidden = !searchInput.value; clearTimeout(searchTimer); searchTimer = setTimeout(runSearch, 120); });
  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { searchInput.value = ''; searchClear.hidden = true; runSearch(); }
    if (e.key === 'Enter') searchResults.querySelector('button')?.click();
  });
  searchClear.onclick = () => { searchInput.value = ''; searchClear.hidden = true; runSearch(); };

  // ---- Embedding-input selector --------------------------------------------------------
  // Switching datasets swaps PCA coordinates + index buffer + legend + counts. Camera,
  // controls, colour crossfade, filters and query texts are never touched; the switch
  // is instantaneous (no morphing). Absent movies are excluded from the index buffer,
  // so they are neither drawn nor raycast — no artificial coordinates, no NaN, no
  // invisible points parked outside the scene.
  const dsNote = $('#ds-note'), dsIndicator = $('#ds-indicator');
  const applyDataset = (name) => {
    dsName = name;
    const d = ds();
    const pres = presentOf[name];
    // Refill positions for present movies. Absent slots keep whatever they held, but
    // the index buffer excludes them so they never render or raycast; both datasets
    // fit the unit cube, so the bounding sphere stays sane either way.
    d.pca.forEach((p, i) => { if (p) pos.set(p, i * 3); });
    geo.attributes.position.needsUpdate = true;
    geo.computeBoundingSphere();
    rebuildIndex(); // present + not legend-hidden movies only
    // Counts, variance and the active-input indicator — all per dataset.
    $('#space-count').textContent = fmt(d.count);
    const varPct = (d.explainedVariance.reduce((a, b) => a + b, 0) * 100).toFixed(1);
    $('#space-var').textContent = varPct + '%';
    // Compact badge over the canvas; the full explanation lives in the sidebar.
    dsIndicator.textContent = `${name === 'full' ? 'Full metadata' : 'Content only'} · PCA ${varPct}%`;
    // Dataset statistics (left sidebar) — every value reflects the ACTIVE dataset.
    $('#stat-movies').textContent = fmt(d.count);
    $('#stat-var').textContent = varPct + '%';
    $('#stat-dims').textContent = fmt(data.dimensions);
    // Short readable model name in the tile; the full identifier stays in the tooltip.
    const modelTile = $('#stat-model');
    modelTile.textContent = data.model.replace('-embedding', '').replace(/:(\d+)b$/i, ' $1B').replace(/^qwen/i, 'Qwen');
    modelTile.title = data.model;
    $('#ds-desc').textContent = name === 'full'
      ? 'Title, year, genres and overview — the production input.'
      : 'Title and overview only — no structured metadata.';
    buildLegend(genreCountOf[name]);
    buildModeLegend(); // visible population changed → refresh the active mode's counts
    // Re-run the active interaction so lines/panel/tooltip match the new dataset.
    // A pinned movie wins; if it is absent from the new dataset, clear it and say why.
    dsNote.hidden = true;
    if (pinned >= 0) {
      if (pres[pinned]) pin(pinned, returnToQuery);
      else {
        const t = movies[pinned].t;
        pin(-1);
        dsNote.textContent = `“${t}” has no overview, so it has no content-only embedding — pin cleared.`;
        dsNote.hidden = false;
      }
    } else if (activeQuery >= 0) runQuery(activeQuery);
    runSearch(); // refresh hit counts and result list for the new membership
  };
  document.querySelectorAll('input[name="ds-input"]').forEach((r) =>
    r.addEventListener('change', () => { if (r.checked) applyDataset(r.value); }));
  applyDataset(dsName); // initial state

  // ---- §04 guided experiments: a step machine over the setters above ----------------
  // Every step is a pure state call into the existing engine — no second renderer,
  // no derived data. The pinned title for the projection-trust experiment is a
  // featured one whose five exported true 1998-d neighbours share nothing with its
  // 3-D neighbours (0 of 5 — the corpus norm). The benchmark's k=10 preservation
  // figures are computed from the database, not from this export.
  const expPanel = $('#exp-panel'), expCap = $('#exp-caption');
  const expBack = $('#exp-back'), expNext = $('#exp-next'), expReset = $('#exp-reset');
  const expChips = [...document.querySelectorAll('.exp-chips .chip')];
  const exp = { at: -1, step: 0 };
  const setDS = (name) => {
    const radio = document.querySelector(`input[name="ds-input"][value="${name}"]`);
    if (radio) radio.checked = true;
    applyDataset(name);
  };
  const colorTo = (mode) => { setColorMode(mode); colorSel.value = mode; };
  const showAllGenres = () => {
    hiddenGenres.clear();
    rebuildIndex(); buildLegend(genreCountOf[dsName]); buildModeLegend();
  };
  // E4 delta, computed from the two datasets' exported top-8 lists — never invented.
  const top8Delta = () => {
    const t1 = data.datasets.full.queries[0].top.slice(0, 8).map((t) => t.i);
    const t2 = data.datasets.contentOnly.queries[0].top.slice(0, 8).map((t) => t.i);
    return { kept: t1.filter((i) => t2.includes(i)).length, moved: t1.filter((i, k) => t2[k] !== i).length };
  };
  const D4 = top8Delta();
  // The projection-trust pin, resolved BY TITLE from the featured list — featured
  // indices shift whenever the corpus is re-exported, so we never store the number.
  const trust = data.featured.find((f) => data.movies[f.i]?.t === 'Spider-Man: Across the Spider-Verse') ?? data.featured[1];
  const trustMovie = data.movies[trust.i];
  const EXPS = [
    { steps: [
      { caption: `These ${fmt(data.count)} vectors were built from title + overview alone — genre labels never went into the model. Orbit a little and study the shapes. What do you notice before I tell you anything?`,
        next: 'Reveal genre →',
        apply: () => { setDS('contentOnly'); colorTo('none'); } },
      { // figures follow the benchmark JSON, read at reveal time — never typed in by hand
        caption: () => {
          const d = bench && bench.datasets.find((x) => x.name === 'contentOnly');
          if (!d) return 'Genre — the label the model never saw. The measurement lives in §05.';
          const pc = (v) => `${(v * 100).toFixed(1)}%`;
          return `Genre — the label the model never saw. The shapes you just noticed track genre families: ${pc(d.any[2])} of a content-only title’s 10 nearest neighbours share at least one genre with it, against ${pc(d.baseline.anyShared)} at random. The measurement lives in §05.`;
        },
        apply: () => colorTo('genre') },
    ] },
    { steps: [
      { caption: () => `Pinned: ${trustMovie.t} (${trustMovie.y}). The lines are its five true 1998-dimensional neighbours — notice how scattered they look in this 3-D picture. Scattering like this is the norm across the corpus.`,
        next: 'See the measured answer →',
        apply: () => { setDS('full'); showAllGenres(); colorTo('genre'); pin(trust.i); } },
      { // figures follow the ACTIVE dataset, read from genre-discovery.json at reveal time
        caption: () => {
          const d = bench && bench.datasets.find((x) => x.name === (dsName === 'full' ? 'fullMetadata' : 'contentOnly'));
          if (!d) return 'Measured figures unavailable — genre-discovery.json did not load.';
          const pc = (v) => `${(v * 100).toFixed(1)}%`;
          return `Measured, not vibes: on this dataset only ${pc(d.preservation[0])} of each title’s exact top-10 survives the projection, and neighbour purity drops from ${pc(d.purity[2])} (exact) to ${pc(d.purityPca[2])} (3-D). The picture is honest about shape — never search it.`;
        },
        apply: () => {} },
    ] },
    { steps: [
      { caption: 'The query §01 promised — “a lonely robot left on an abandoned Earth…” — run as one exact 1998-d search with full metadata. Study the ranked top 8.',
        next: 'Switch to content only →',
        apply: () => { setDS('full'); showAllGenres(); colorTo('genre'); runQuery(0); } },
      { caption: `Of the top 8, ${D4.kept} also appear under content-only and ${D4.moved} of the 8 slots changed occupant. Same engine, same candidate pool — only the text that went into the model differs. The paired A/B experiment in §05 measures exactly this shift.`,
        apply: () => setDS('contentOnly') },
    ] },
  ];
  const showStep = () => {
    const e = EXPS[exp.at], s = e.steps[exp.step];
    expCap.textContent = typeof s.caption === 'function' ? s.caption() : s.caption;
    expBack.disabled = exp.step === 0;
    const last = exp.step === e.steps.length - 1;
    expNext.hidden = last;
    if (!last) expNext.textContent = s.next ?? 'Next →';
    expChips.forEach((c, k) => c.classList.toggle('active', k === exp.at));
  };
  const resetUniverse = () => {
    exp.at = -1; expPanel.hidden = true;
    expChips.forEach((c) => c.classList.remove('active'));
    setDS('full'); showAllGenres(); colorTo('genre');
    pin(-1);
    activeQuery = -1;
    document.querySelectorAll('#query-list button').forEach((b) => b.classList.remove('active'));
    marker.visible = false; $('#results-block').hidden = true;
    clearConnections(); ring.visible = false;
    camera.position.set(0, 0.6, 3.2); controls.target.set(0, 0, 0);
    controls.autoRotate = !reduceMotion; controls.update();
    $('#opt-spin').checked = !reduceMotion;
    uniformChk.checked = false; uniformSize = false; uniformNote.hidden = true;
    dsNote.hidden = true;
    recolor();
  };
  expChips.forEach((c) => c.addEventListener('click', () => {
    exp.at = +c.dataset.exp; exp.step = 0;
    expPanel.hidden = false;
    EXPS[exp.at].steps[0].apply();
    showStep();
  }));
  expNext.addEventListener('click', () => {
    const e = EXPS[exp.at];
    if (exp.at >= 0 && exp.step < e.steps.length - 1) { exp.step++; e.steps[exp.step].apply(); showStep(); }
  });
  expBack.addEventListener('click', () => {
    if (exp.at >= 0 && exp.step > 0) { exp.step--; EXPS[exp.at].steps[exp.step].apply(); showStep(); }
  });
  expReset.addEventListener('click', resetUniverse);
  // Keep a live caption honest if the visitor switches datasets mid-experiment.
  document.querySelectorAll('input[name="ds-input"]').forEach((r) =>
    r.addEventListener('change', () => {
      if (exp.at < 0) return;
      const s = EXPS[exp.at].steps[exp.step];
      expCap.textContent = typeof s.caption === 'function' ? s.caption() : s.caption;
    }));

  renderer.domElement.addEventListener('pointermove', (e) => {
    const r = renderer.domElement.getBoundingClientRect();
    mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    tooltip.style.left = e.clientX - r.left + 14 + 'px';
    tooltip.style.top = e.clientY - r.top + 14 + 'px';
  });
  renderer.domElement.addEventListener('pointerleave', () => mouse.set(2, 2));
  let downAt = null;
  renderer.domElement.addEventListener('pointerdown', (e) => (downAt = [e.clientX, e.clientY]));
  renderer.domElement.addEventListener('pointerup', (e) => {
    if (downAt && Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) < 4 && hovered >= 0) pin(hovered);
    downAt = null;
  });

  // Double-click toggles full screen; Esc leaves it. The ResizeObserver below re-fits the renderer.
  const wrap = host.closest('.space-wrap');
  const setFullscreen = (on) => {
    wrap.classList.toggle('fullscreen', on);
    document.body.classList.toggle('space-fullscreen', on);
    $('#tb-fullscreen').setAttribute('aria-pressed', String(on));
  };
  renderer.domElement.addEventListener('dblclick', () => setFullscreen(!wrap.classList.contains('fullscreen')));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setFullscreen(false); });

  // Floating toolbar: reset view, presentation mode, sidebar collapse/expand.
  // On narrow layouts the sidebars are drawers, so the same buttons toggle the
  // show-* classes instead of hide-* (the CSS decides which model applies).
  const camHome = camera.position.clone(), targetHome = controls.target.clone();
  const resetView = () => { camera.position.copy(camHome); controls.target.copy(targetHome); controls.update(); };
  const mobileLayout = () => matchMedia('(max-width: 940px)').matches;
  const togglePanel = (btn, side) => {
    const hideCls = `hide-${side}`, showCls = `show-${side}`;
    const open = mobileLayout() ? wrap.classList.contains(showCls) : !wrap.classList.contains(hideCls);
    if (mobileLayout()) wrap.classList.toggle(showCls, !open);
    else wrap.classList.toggle(hideCls, open);
    btn.setAttribute('aria-pressed', String(!open));
  };
  $('#tb-reset').onclick = resetView;
  $('#opt-reset').onclick = resetView;
  $('#tb-fullscreen').onclick = () => setFullscreen(!wrap.classList.contains('fullscreen'));
  $('#tb-left').onclick = (e) => togglePanel(e.currentTarget, 'left');
  $('#tb-right').onclick = (e) => togglePanel(e.currentTarget, 'right');

  const resize = () => {
    const w = host.clientWidth, h = host.clientHeight;
    if (!w || !h) return;
    // updateStyle=true pins the CSS size to w×h; the backing store is w×h×devicePixelRatio.
    renderer.setSize(w, h, true);
    camera.aspect = w / h; camera.updateProjectionMatrix();
    mat.uniforms.uScale.value = h / 620;
  };
  new ResizeObserver(resize).observe(host);
  resize();
  $('#space-loading').remove();

  // Tooltip for one hovered movie. Extracted so a colour-mode switch can refresh an
  // already-open tooltip in place (the render loop only rewrites it on hover change).
  const renderTooltip = (idx) => {
    const m = movies[idx];
    tooltip.hidden = false;
    // Genre names stay available as text; only the colour indicator is hidden.
    // The active colouring attribute and this movie's value are shown, so the
    // colour is never ambiguous — in "None" mode the line states that plainly.
    const attrLine = colorMode === 'none' ? 'Colouring: none — neutral'
      : `Colour by ${MODE_LABELS[colorMode]}: ${escapeHtml(colourAttrValue(idx))}`;
    tooltip.innerHTML = `<b>${escapeHtml(m.t)} (${m.y})</b><span class="g${colorMode === 'genre' ? '' : ' off'}">${m.ty === 'tv' ? 'TV series · ' : ''}${m.g.replaceAll('|', ' · ')}</span>
      <div class="muted">${escapeHtml(attrLine)}</div>
      <div class="muted">★ ${m.r ?? '–'} · ${fmt(m.n)} votes</div>${m.o ? `<div class="muted small">${escapeHtml(m.o)}…</div>` : ''}`;
    host.style.cursor = 'pointer';
  };
  const render = () => {
    // Colour-mode crossfade: wall-clock timed (frame-rate independent), ~800 ms.
    if (colorAnimating) {
      const t = Math.min(1, (performance.now() - colorMixStart) / COLOR_ANIM_MS);
      colorMix = colorMixFrom + (colorMixTarget - colorMixFrom) * (t * t * (3 - 2 * t)); // smoothstep
      applyPointColors();
      if (t >= 1) { colorMix = colorMixTarget; colorAnimating = false; }
    }
    // Connection grow-then-pulse animation (wall-clock timed).
    if (lineFrom && !reduceMotion) {
      const now = performance.now();
      const t = Math.min(1, (now - lineGrowStart) / LINE_GROW_MS);
      updateLines(t);
      if (t >= 1) { if (!pulses.visible) pulses.visible = true; updatePulses(now); }
    }
    controls.update();
    raycaster.setFromCamera(mouse, camera);
    const hit = raycaster.intersectObject(points)[0];
    const idx = hit ? hit.index : -1;
    if (idx !== hovered) {
      hovered = idx;
      if (idx >= 0) renderTooltip(idx);
      else { tooltip.hidden = true; host.style.cursor = ''; }
    }
    if (ring.visible) ring.lookAt(camera.position);
    if (marker.visible) marker.rotation.y += 0.02;
    renderer.render(scene, camera);
    requestAnimationFrame(render);
  };
  // Debug hook — inert unless the page is loaded with ?debug=1. Gives the automated
  // checks direct read access to render state (camera, buffer hashes, interaction
  // state) so coordinate/camera invariance can be asserted, not just eyeballed.
  // Nothing here runs or allocates during normal use.
  if (new URLSearchParams(location.search).has('debug')) {
    const fnv = (arr) => { // FNV-1a over the raw bytes — deterministic, allocation-free
      let h = 0x811c9dc5;
      const b = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
      for (let k = 0; k < b.length; k++) { h ^= b[k]; h = Math.imul(h, 0x01000193); }
      return (h >>> 0).toString(16);
    };
    window.__viz = {
      state: () => ({
        dsName, colorMode, colorMix: +colorMix.toFixed(4),
        cam: camera.position.toArray().map((v) => +v.toFixed(6)),
        target: controls.target.toArray().map((v) => +v.toFixed(6)),
        posHash: fnv(geo.attributes.position.array),
        colHash: fnv(geo.attributes.color.array),
        sizeHash: fnv(geo.attributes.aSize.array),
        indexCount: geo.index.count,
        hiddenGenres: [...hiddenGenres].sort(),
        searchHits: [...searchHits].sort((a, b) => a - b),
        pinned, activeQuery, hovered,
        autoRotate: controls.autoRotate,
      }),
      project: (i) => { // screen coords of a movie's point (for hover simulation)
        const v = new THREE.Vector3(...ds().pca[i]).project(camera);
        const r = renderer.domElement.getBoundingClientRect();
        return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
      },
      setColorMode, pin,
    };
  }
  render();
}

// ---------------------------------------------------------------- 05 results
// Genre-discovery benchmark, rendered from docs/data/genre-discovery.json — nothing
// is hard-coded. The chart compares the EXACT full-dimensional neighbour search with
// the same search in the PCA-reduced 3-D view. DiskANN stays illustrative: this repo
// creates no index, so no ANN measurements exist to show (and none are invented).
function resultsSection() {
  // The init loop's try/catch cannot see promise rejections — catch here instead.
  loadResults().catch((err) => console.error('resultsSection failed:', err));
}

async function loadResults() {
  const svg = $('#results-chart');
  if (!svg) return;
  const bench = await benchP; // shadows the module-level copy for this function
  if (!bench) return; // JSON missing: §05 keeps its placeholders rather than throwing
  const by = (name) => bench.datasets.find((d) => d.name === name);
  const full = by('fullMetadata'), content = by('contentOnly');
  const pct = (v) => `${(v * 100).toFixed(1)}%`;
  const MONO = 'ui-monospace, Menlo, monospace';

  // --- grouped bar chart: purity@k for A-exact / B-exact / A-in-PCA, + baseline ---
  const ks = bench.kValues;
  const W = 800, H = 300, PL = 46, PR = 12, PT = 16, PB = 36;
  const plotW = W - PL - PR, plotH = H - PT - PB;
  const rawMax = Math.max(...ks.map((_, ki) =>
    Math.max(full.purity[ki], content.purity[ki], full.purityPca[ki], content.purityPca[ki])),
    full.baseline.firstGenre);
  const stepV = 0.2, top = Math.ceil((rawMax * 1.05) / stepV) * stepV; // round axis: 0/20/40/60%
  const y = (v) => PT + plotH - (plotH * v) / top;
  const groupW = plotW / ks.length, barW = 28, gap = 4;
  let s = '';
  for (let v = 0; v <= top + 1e-9; v += stepV) {
    const yy = y(v);
    s += `<line x1="${PL}" y1="${yy}" x2="${W - PR}" y2="${yy}" stroke="#273043" stroke-width="1" stroke-dasharray="3 4"/>`;
    s += `<text x="${PL - 8}" y="${yy + 3}" text-anchor="end" font-size="10" fill="#8b94a7" font-family="${MONO}">${Math.round(v * 100)}%</text>`;
  }
  ks.forEach((k, ki) => {
    const x0 = PL + groupW * ki + groupW / 2;
    const series = [
      [full.purity[ki], 'b-exact', 'A exact (1998-d)'],
      [content.purity[ki], 'b-content', 'B exact (1998-d)'],
      [full.purityPca[ki], 'b-pca', 'A in PCA 3-D'],
      [content.purityPca[ki], 'b-pca2', 'B in PCA 3-D'],
    ];
    const total = series.length * barW + (series.length - 1) * gap;
    series.forEach(([v, cls, label], bi) => {
      const bx = x0 - total / 2 + bi * (barW + gap), vy = y(v);
      s += `<rect class="${cls}" x="${bx}" y="${vy}" width="${barW}" height="${PT + plotH - vy}" rx="3"><title>${label} purity@${k}: ${pct(v)}</title></rect>`;
      s += `<text x="${bx + barW / 2}" y="${vy - 5}" text-anchor="middle" font-size="9" fill="#c6cddb" font-family="${MONO}">${pct(v)}</text>`;
    });
    s += `<text x="${x0}" y="${H - 12}" text-anchor="middle" font-size="11" fill="#8b94a7" font-family="${MONO}">k=${k}</text>`;
  });
  // neutral grey dashes: the baseline is a property of the metric, not of a series
  s += `<line x1="${PL}" y1="${y(full.baseline.firstGenre)}" x2="${W - PR}" y2="${y(full.baseline.firstGenre)}" stroke="#8b94a7" stroke-width="1.5" stroke-dasharray="6 5"><title>random baseline (full metadata): ${pct(full.baseline.firstGenre)}</title></line>`;
  svg.innerHTML = s;

  // --- key-results table: A-full / A-subset / B, one row per metric --------------
  const rows = [
    ['titles', (d) => fmt(d.count)],
    ['purity@10 (1998-d cosine)', (d) => pct(d.purity[2])],
    ['any-shared-genre@10', (d) => pct(d.any[2])],
    ['mean Jaccard@10', (d) => d.jaccard[2].toFixed(3)],
    ['PCA variance (3 dims)', (d) => pct(d.cumulativeVariance[2])],
    ['neighbour preservation@10', (d) => pct(d.preservation[0])],
    ['random baseline (first genre)', (d) => pct(d.baseline.firstGenre)],
    ['random baseline (any shared genre)', (d) => pct(d.baseline.anyShared)],
    ['random baseline (Jaccard)', (d) => d.baseline.jaccard.toFixed(3)],
  ];
  $('#results-table tbody').innerHTML = rows
    .map(([label, f]) => `<tr><td>${label}</td><td>${f(full)}</td><td>${f(content)}</td></tr>`)
    .join('');

  // --- prose spans: every figure in the "what the numbers say" card --------------
  const set = (id, v) => { const e = $(id); if (e) e.textContent = v; };
  set('#res-gen-at', bench.generatedAt ? bench.generatedAt.slice(0, 10) : '–');
  set('#res-shared10', pct(content.any[2]));
  set('#res-shared-base', pct(content.baseline.anyShared));
  set('#res-purity10', pct(full.purity[2]));
  set('#res-purity10b', pct(content.purity[2]));
  set('#res-paired-diff', pairedDiff());
  set('#res-pca-purity10', pct(full.purityPca[2]));
  set('#res-preserve', pct(content.preservation[0]));
  set('#res-preserve-rand', `${(10 / (content.count - 1) * 100).toFixed(2)}%`);
  function pairedDiff() {
    const m = bench.pairedComparison?.purity?.[2]?.mean;
    return m == null ? '–' : `${m < 0 ? '−' : '+'}${Math.abs(m * 100).toFixed(1)} pp`;
  }
}

// ---------------------------------------------------------------- 03 distance playground
function distancePlayground() {
  const svg = $('#dist-svg');
  const C = 210, S = 150;
  const a = { x: 0.8, y: 0.3 }, b = { x: 0.35, y: 0.75 };
  const toPx = (v) => [C + v.x * S, C - v.y * S];
  const fromPx = (px, py) => ({ x: (px - C) / S, y: (C - py) / S });

  svg.innerHTML = `
    <defs>
      <marker id="arrA" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" fill="#7c9cff"/></marker>
      <marker id="arrB" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" fill="#4fd1c5"/></marker>
    </defs>
    <g id="grid" stroke="#1b2232"></g>
    <circle cx="${C}" cy="${C}" r="${S}" fill="none" stroke="#273043" stroke-dasharray="3 4"/>
    <line x1="${C}" y1="20" x2="${C}" y2="400" stroke="#273043"/><line x1="20" y1="${C}" x2="400" y2="${C}" stroke="#273043"/>
    <path id="arc" fill="rgba(124,156,255,0.12)" stroke="#7c9cff" stroke-width="1"/>
    <line id="euc" stroke="#f6ad55" stroke-dasharray="4 3" stroke-width="1.5"/>
    <line id="va" x1="${C}" y1="${C}" stroke="#7c9cff" stroke-width="3" marker-end="url(#arrA)"/>
    <line id="vb" x1="${C}" y1="${C}" stroke="#4fd1c5" stroke-width="3" marker-end="url(#arrB)"/>
    <text id="theta" fill="#c9d4ff" font-size="13" font-family="monospace"></text>
    <circle id="ha" r="11" fill="#7c9cff" fill-opacity="0.25" stroke="#7c9cff" cursor="grab"/>
    <circle id="hb" r="11" fill="#4fd1c5" fill-opacity="0.25" stroke="#4fd1c5" cursor="grab"/>
    <text x="24" y="40" fill="#8b94a7" font-size="11">drag the circles · dashed ring = unit length</text>
    <text id="la" fill="#7c9cff" font-size="12" font-weight="600">a</text>
    <text id="lb" fill="#4fd1c5" font-size="12" font-weight="600">b</text>`;
  const grid = svg.querySelector('#grid');
  for (let i = -2; i <= 2; i++) if (i) {
    el('line', { x1: C + i * S / 2, x2: C + i * S / 2, y1: 20, y2: 400 }, grid);
    el('line', { y1: C + i * S / 2, y2: C + i * S / 2, x1: 20, x2: 400 }, grid);
  }

  const update = () => {
    const [ax, ay] = toPx(a), [bx, by] = toPx(b);
    const set = (id, attrs) => Object.entries(attrs).forEach(([k, v]) => svg.querySelector(id).setAttribute(k, v));
    set('#va', { x2: ax, y2: ay }); set('#vb', { x2: bx, y2: by });
    set('#ha', { cx: ax, cy: ay }); set('#hb', { cx: bx, cy: by });
    set('#euc', { x1: ax, y1: ay, x2: bx, y2: by });
    set('#la', { x: ax + 12, y: ay - 8 }); set('#lb', { x: bx + 12, y: by - 8 });

    const dot = a.x * b.x + a.y * b.y;
    const la = Math.hypot(a.x, a.y), lb = Math.hypot(b.x, b.y);
    const cos = la && lb ? dot / (la * lb) : 0;
    const theta = Math.acos(Math.max(-1, Math.min(1, cos)));
    const euc = Math.hypot(a.x - b.x, a.y - b.y);

    // angle arc
    const r = 38, angA = Math.atan2(a.y, a.x), angB = Math.atan2(b.y, b.x);
    let d0 = angA, d1 = angB;
    if (((d1 - d0 + Math.PI * 3) % (Math.PI * 2)) - Math.PI < 0) [d0, d1] = [d1, d0];
    const sweep = ((d1 - d0) + Math.PI * 2) % (Math.PI * 2);
    const p0 = [C + r * Math.cos(d0), C - r * Math.sin(d0)], p1 = [C + r * Math.cos(d1), C - r * Math.sin(d1)];
    set('#arc', { d: `M${C} ${C} L${p0[0]} ${p0[1]} A${r} ${r} 0 ${sweep > Math.PI ? 1 : 0} 0 ${p1[0]} ${p1[1]} Z` });
    const mid = d0 + sweep / 2;
    set('#theta', { x: C + 52 * Math.cos(mid) - 10, y: C - 52 * Math.sin(mid) + 4 });

    // zero-length guard: a collapsed vector has no direction, so cosine is undefined
    const guard = la < 1e-6 || lb < 1e-6;
    svg.querySelector('#theta').textContent = guard ? 'θ=–' : `θ=${(theta * 180 / Math.PI).toFixed(0)}°`;
    $('#m-sim').textContent = guard ? '–' : cos.toFixed(3);
    $('#m-cos').textContent = guard ? '–' : (1 - cos).toFixed(3);
    $('#m-dot').textContent = dot.toFixed(3);
    $('#m-euc').textContent = euc.toFixed(3);
    $('#m-la').textContent = la.toFixed(2);
    $('#m-lb').textContent = lb.toFixed(2);
    $('#m-guard').hidden = !guard;
  };

  let drag = null;
  const pt = svg.createSVGPoint();
  const toLocal = (e) => { pt.x = e.clientX; pt.y = e.clientY; return pt.matrixTransform(svg.getScreenCTM().inverse()); };
  // setPointerCapture can throw for synthetic pointers (tests); dragging still works without it
  svg.querySelector('#ha').addEventListener('pointerdown', (e) => { drag = a; try { svg.setPointerCapture(e.pointerId); } catch { /* noop */ } });
  svg.querySelector('#hb').addEventListener('pointerdown', (e) => { drag = b; try { svg.setPointerCapture(e.pointerId); } catch { /* noop */ } });
  svg.addEventListener('pointermove', (e) => { if (!drag) return; const p = toLocal(e); const v = fromPx(p.x, p.y); drag.x = Math.max(-1.25, Math.min(1.25, v.x)); drag.y = Math.max(-1.25, Math.min(1.25, v.y)); update(); });
  svg.addEventListener('pointerup', () => (drag = null));
  update();
}

// ---------------------------------------------------------------- 03b real cosine matrix
function cosineMatrix() {
  const f = data.featured;
  const host = $('#cos-matrix');
  host.style.gridTemplateColumns = `140px repeat(${f.length}, 1fr)`;
  const cos = (u, v) => { let d = 0, nu = 0, nv = 0; for (let i = 0; i < u.length; i++) { d += u[i] * v[i]; nu += u[i] * u[i]; nv += v[i] * v[i]; } return 1 - d / Math.sqrt(nu * nv); };
  host.appendChild(Object.assign(document.createElement('div'), { className: 'h' }));
  for (const x of f) host.appendChild(Object.assign(document.createElement('div'), { className: 'h', textContent: movies[x.i].t, style: 'text-align:center' }));
  for (const r of f) {
    host.appendChild(Object.assign(document.createElement('div'), { className: 'h', textContent: movies[r.i].t }));
    for (const c of f) {
      const d = cos(r.v, c.v);
      const cell = document.createElement('div');
      cell.className = 'v'; cell.textContent = d.toFixed(3);
      const t = Math.max(0, Math.min(1, 1 - d / 0.6)); // 0 → neutral, 1 → strong
      cell.style.background = `rgba(124,156,255,${0.08 + t * 0.55})`;
      host.appendChild(cell);
    }
  }
}

// ---------------------------------------------------------------- utils
function escapeHtml(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]); }
