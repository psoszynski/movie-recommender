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
// Two embedding-input datasets share ONE movie metadata block; per-dataset geometry
// (PCA coords, neighbours, query rankings, explained variance) lives under data.datasets.
// Arrays there are global-indexed: a null entry = that movie has no vector in that
// dataset (e.g. no overview → no content-only embedding).
let dsName = 'full';
const ds = () => data.datasets[dsName];

// Each section is independent: a failure in one (e.g. no WebGL) must not take the rest down.
for (const init of [vectorSpace, resultsSection]) {
  try { init(); } catch (err) { console.error(`${init.name} failed:`, err); }
}

// ---------------------------------------------------------------- hero background
function heroBackground() {
  const svg = $('#hero-bg');
  const W = 1200, H = 600;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('preserveAspectRatio', 'xMidYMid slice');
  const pts = Array.from({ length: 70 }, () => ({
    x: Math.random() * W, y: Math.random() * H,
    vx: (Math.random() - 0.5) * 0.25, vy: (Math.random() - 0.5) * 0.25,
    r: 1 + Math.random() * 2,
  }));
  const lines = el('g', { stroke: '#7c9cff', 'stroke-opacity': 0.18, 'stroke-width': 1 }, svg);
  const dots = el('g', { fill: '#7c9cff' }, svg);
  const dotEls = pts.map((p) => el('circle', { r: p.r, opacity: 0.7 }, dots));
  const lineEls = [];
  const step = () => {
    for (const p of pts) {
      p.x = (p.x + p.vx + W) % W; p.y = (p.y + p.vy + H) % H;
    }
    dotEls.forEach((c, i) => { c.setAttribute('cx', pts[i].x); c.setAttribute('cy', pts[i].y); });
    let li = 0;
    for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {
      const dx = pts[i].x - pts[j].x, dy = pts[i].y - pts[j].y, d2 = dx * dx + dy * dy;
      if (d2 < 130 * 130) {
        const l = lineEls[li] ?? (lineEls[li] = el('line', {}, lines));
        l.setAttribute('x1', pts[i].x); l.setAttribute('y1', pts[i].y);
        l.setAttribute('x2', pts[j].x); l.setAttribute('y2', pts[j].y);
        l.setAttribute('stroke-opacity', 0.22 * (1 - Math.sqrt(d2) / 130));
        li++;
      }
    }
    for (let k = li; k < lineEls.length; k++) lineEls[k].setAttribute('stroke-opacity', 0);
    if (!reduceMotion) requestAnimationFrame(step);
  };
  step();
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

  // Provider tabs
  document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('active', x === b));
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.dataset.panel === b.dataset.tab));
  }));
}

// ---------------------------------------------------------------- 02 three.js space
function vectorSpace() {
  const host = $('#space-canvas');
  const tooltip = $('#space-tooltip');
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
  const baseCol = new Float32Array(n * 3);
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
    tmp.set(GENRE_COLORS[m.g.split('|')[0] ?? ''] ?? '#718096');
    baseCol.set([tmp.r, tmp.g, tmp.b], i * 3);
    size[i] = 0.012 + Math.min(m.n, 300) / 300 * 0.03;
  });
  col.set(baseCol);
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
  const showAllBtn = $('#genre-showall');
  const hiddenGenres = new Set();
  let legendAll = false; // "Show all" expands past the top 12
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
    const colorsOn = $('#opt-colors').checked;
    const entries = Object.entries(counts).sort((a, b) => b[1] - a[1]);
    showAllBtn.hidden = entries.length <= 12;
    showAllBtn.textContent = legendAll ? 'Show top 12' : `Show all ${entries.length} genres`;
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
      });
      legendSwatches.push(sw);
      legend.appendChild(d);
    });
  };
  showAllBtn.onclick = () => { legendAll = !legendAll; buildLegend(genreCountOf[dsName]); };

  // Genre-colour crossfade state. colorMix: 1 = genre colours, 0 = neutral white.
  // Animated on wall-clock time (not per-frame increments) so the 800 ms fade is
  // frame-rate independent; positions, camera and PCA data are never touched here.
  const tmpC = new THREE.Color(NEUTRAL_CSS);
  const NEUTRAL = [tmpC.r, tmpC.g, tmpC.b];
  const COLOR_ANIM_MS = 800;
  let colorMix = 1, colorMixFrom = 1, colorMixTarget = 1, colorMixStart = 0;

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
  // Writes the color/size buffers in place (no allocation). colour = mix(neutral,
  // genre, colorMix) × dim factor, so the toggle crossfades without moving anything.
  const applyPointColors = () => {
    for (let i = 0; i < n; i++) {
      const i3 = i * 3;
      const hl = highlightSet.has(i);
      // Unrelated points are dimmed hard (hue kept, so context remains) while matched
      // points get a size boost + halo, staying legible inside dense regions.
      const f = dimActive && !hl ? 0.09 : 1;
      col[i3] = (NEUTRAL[0] + (baseCol[i3] - NEUTRAL[0]) * colorMix) * f;
      col[i3 + 1] = (NEUTRAL[1] + (baseCol[i3 + 1] - NEUTRAL[1]) * colorMix) * f;
      col[i3 + 2] = (NEUTRAL[2] + (baseCol[i3 + 2] - NEUTRAL[2]) * colorMix) * f;
      const foc = i === focusIdx; // hovered results row → glow its 3-D point
      size[i] = hl ? baseSize[i] * 2.0 : (foc ? baseSize[i] * 1.6 : baseSize[i]);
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
  // Results-panel genre chips follow the colour toggle (names always stay as text).
  const syncPanelChips = () => panelChips.forEach((c) => { c.style.background = colorMixTarget ? c.dataset.color : NEUTRAL_CSS; });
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
    b.onclick = () => runQuery(i);
    ql.appendChild(b);
  });
  $('#opt-spin').addEventListener('change', (e) => (controls.autoRotate = e.target.checked));
  $('#opt-dim').addEventListener('change', recolor);
  $('#opt-colors').addEventListener('change', (e) => {
    const on = e.target.checked;
    // Crossfade from wherever we currently are, so mid-animation flips stay smooth.
    colorMixFrom = colorMix; colorMixTarget = on ? 1 : 0; colorMixStart = performance.now();
    if (reduceMotion) { colorMix = colorMixTarget; applyPointColors(); }
    legendSwatches.forEach((sw) => { sw.style.background = sw.dataset.hidden ? 'transparent' : (on ? sw.dataset.color : NEUTRAL_CSS); });
    syncPanelChips();
  });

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
      ? 'Title, year, genres, tags and overview — the production input.'
      : 'Title and overview only — no structured metadata.';
    buildLegend(genreCountOf[name]);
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

  const render = () => {
    // Genre-colour crossfade: wall-clock timed (frame-rate independent), ~800 ms.
    if (colorMix !== colorMixTarget) {
      const t = Math.min(1, (performance.now() - colorMixStart) / COLOR_ANIM_MS);
      colorMix = colorMixFrom + (colorMixTarget - colorMixFrom) * (t * t * (3 - 2 * t)); // smoothstep
      applyPointColors();
      if (t >= 1) colorMix = colorMixTarget;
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
      if (idx >= 0) {
        const m = movies[idx];
        tooltip.hidden = false;
        // Genre names stay available as text; only the colour indicator is hidden.
        tooltip.innerHTML = `<b>${escapeHtml(m.t)} (${m.y})</b><span class="g${colorMixTarget ? '' : ' off'}">${m.ty === 'tv' ? 'TV series · ' : ''}${m.g.replaceAll('|', ' · ')}</span>
          <div class="muted">★ ${m.r ?? '–'} · ${fmt(m.n)} ${m.s === 'tmdb' ? 'TMDB votes' : 'ratings'}</div>${m.o ? `<div class="muted small">${escapeHtml(m.o)}…</div>` : ''}`;
        host.style.cursor = 'pointer';
      } else { tooltip.hidden = true; host.style.cursor = ''; }
    }
    if (ring.visible) ring.lookAt(camera.position);
    if (marker.visible) marker.rotation.y += 0.02;
    renderer.render(scene, camera);
    requestAnimationFrame(render);
  };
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
  const bench = await fetch('data/genre-discovery.json', { cache: 'no-cache' }).then((r) => r.json());
  const by = (name) => bench.datasets.find((d) => d.name === name);
  const full = by('fullMetadata'), sub = by('fullMetadataSubset'), content = by('contentOnly');
  const pct = (v) => `${(v * 100).toFixed(1)}%`;
  const MONO = 'ui-monospace, Menlo, monospace';

  // --- grouped bar chart: purity@k, exact (1998-d) vs PCA 3-D, + baseline line ---
  const ks = bench.kValues;
  const W = 720, H = 300, PL = 46, PR = 12, PT = 16, PB = 36;
  const plotW = W - PL - PR, plotH = H - PT - PB;
  const maxV = Math.max(...ks.map((_, ki) => Math.max(full.purity[ki], full.purityPca[ki])), full.baseline.firstGenre) * 1.15;
  const y = (v) => PT + plotH - (plotH * v) / maxV;
  const groupW = plotW / ks.length, barW = 34;
  let s = '';
  for (const f of [0.25, 0.5, 0.75, 1]) {
    const v = maxV * f, yy = y(v);
    s += `<line x1="${PL}" y1="${yy}" x2="${W - PR}" y2="${yy}" stroke="#273043" stroke-width="1" stroke-dasharray="3 4"/>`;
    s += `<text x="${PL - 8}" y="${yy + 3}" text-anchor="end" font-size="10" fill="#8b94a7" font-family="${MONO}">${Math.round(v * 100)}%</text>`;
  }
  ks.forEach((k, ki) => {
    const x0 = PL + groupW * ki + groupW / 2;
    [[full.purity[ki], 'b-exact', 'exact (1998-d)'], [full.purityPca[ki], 'b-pca', 'PCA 3-D']].forEach(([v, cls, label], bi) => {
      const bx = x0 + (bi === 0 ? -barW - 3 : 3), vy = y(v);
      s += `<rect class="${cls}" x="${bx}" y="${vy}" width="${barW}" height="${PT + plotH - vy}" rx="3"><title>${label} purity@${k}: ${pct(v)}</title></rect>`;
      s += `<text x="${bx + barW / 2}" y="${vy - 5}" text-anchor="middle" font-size="10" fill="#c6cddb" font-family="${MONO}">${pct(v)}</text>`;
    });
    s += `<text x="${x0}" y="${H - 12}" text-anchor="middle" font-size="11" fill="#8b94a7" font-family="${MONO}">k=${k}</text>`;
  });
  s += `<line x1="${PL}" y1="${y(full.baseline.firstGenre)}" x2="${W - PR}" y2="${y(full.baseline.firstGenre)}" stroke="#f6ad55" stroke-width="1.5" stroke-dasharray="6 5"><title>random baseline: ${pct(full.baseline.firstGenre)}</title></line>`;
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
  ];
  $('#results-table tbody').innerHTML = rows
    .map(([label, f]) => `<tr><td>${label}</td><td>${f(full)}</td><td>${f(sub)}</td><td>${f(content)}</td></tr>`)
    .join('');

  // --- prose spans: every figure in the "what the numbers say" card --------------
  const set = (id, v) => { const e = $(id); if (e) e.textContent = v; };
  set('#res-gen-at', bench.generatedAt ? bench.generatedAt.slice(0, 10) : '–');
  set('#res-purity10', pct(full.purity[2]));
  set('#res-baseline', pct(full.baseline.firstGenre));
  set('#res-pca-var', pct(full.cumulativeVariance[2]));
  set('#res-pca-purity10', pct(full.purityPca[2]));
  const paired = bench.pairedComparison?.purity?.[2]?.mean;
  set('#res-paired-diff', paired == null ? '–' : `${paired < 0 ? '−' : '+'}${Math.abs(paired * 100).toFixed(1)} pp`);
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
    svg.querySelector('#theta').textContent = `θ=${(theta * 180 / Math.PI).toFixed(0)}°`;

    $('#m-cos').textContent = (1 - cos).toFixed(3);
    $('#m-euc').textContent = euc.toFixed(3);
    $('#m-dot').textContent = (-dot).toFixed(3);
  };

  let drag = null;
  const pt = svg.createSVGPoint();
  const toLocal = (e) => { pt.x = e.clientX; pt.y = e.clientY; return pt.matrixTransform(svg.getScreenCTM().inverse()); };
  svg.querySelector('#ha').addEventListener('pointerdown', (e) => { drag = a; svg.setPointerCapture(e.pointerId); });
  svg.querySelector('#hb').addEventListener('pointerdown', (e) => { drag = b; svg.setPointerCapture(e.pointerId); });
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

// ---------------------------------------------------------------- 04 exact-scan animation
function scanAnimation() {
  const svg = $('#scan-svg');
  const COLS = 28, ROWS = 12, CW = 11, CH = 11, GAP = 3, X0 = 14, Y0 = 40;
  const TOTAL_ROWS = data.count, cells = COLS * ROWS;
  el('text', { x: X0, y: 22, fill: '#8b94a7', 'font-size': 11 }, svg).textContent = `Movies table — each cell ≈ ${Math.round(TOTAL_ROWS / cells)} rows`;
  el('text', { x: 420, y: 22, fill: '#8b94a7', 'font-size': 11 }, svg).textContent = 'TOP 10';
  const grid = el('g', {}, svg);
  const cellEls = [];
  for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++)
    cellEls.push(el('rect', { x: X0 + c * (CW + GAP), y: Y0 + r * (CH + GAP), width: CW, height: CH, rx: 2, fill: '#1b2232' }, grid));
  const dists = cellEls.map(() => 0.25 + Math.random() * 0.5);
  // Plant some clear winners so the top-10 is visually distinct.
  for (let k = 0; k < 14; k++) dists[Math.floor(Math.random() * cells)] = 0.1 + Math.random() * 0.12;

  const resG = el('g', {}, svg);
  const slots = Array.from({ length: 10 }, (_, i) => el('rect', { x: 420, y: Y0 + i * 17, width: 80, height: 13, rx: 3, fill: '#1b2232', stroke: '#273043' }, resG));
  const slotTxt = Array.from({ length: 10 }, (_, i) => el('text', { x: 426, y: Y0 + i * 17 + 10, fill: '#e6e9f0', 'font-size': 9, 'font-family': 'monospace' }, resG));
  const cursor = el('rect', { width: CW + 4, height: CH + 4, rx: 3, fill: 'none', stroke: '#f6e05e', 'stroke-width': 1.5, opacity: 0 }, svg);
  const status = $('#scan-status');
  const heat = (d) => { const t = Math.max(0, Math.min(1, (0.75 - d) / 0.65)); return `rgb(${Math.round(27 + t * 97)}, ${Math.round(34 + t * 122)}, ${Math.round(50 + t * 205)})`; };

  let running = false;
  $('#scan-play').addEventListener('click', async () => {
    if (running) return; running = true; $('#scan-play').disabled = true;
    cellEls.forEach((c) => c.setAttribute('fill', '#1b2232'));
    slots.forEach((s) => s.setAttribute('stroke', '#273043')); slotTxt.forEach((t) => (t.textContent = ''));
    cursor.setAttribute('opacity', 1);
    const perTick = reduceMotion ? cells : 3;
    for (let i = 0; i < cells; i += perTick) {
      for (let k = i; k < Math.min(cells, i + perTick); k++) {
        const c = cellEls[k];
        c.setAttribute('fill', heat(dists[k]));
        cursor.setAttribute('x', +c.getAttribute('x') - 2); cursor.setAttribute('y', +c.getAttribute('y') - 2);
      }
      status.textContent = `${fmt(TOTAL_ROWS)} rows · ${fmt(Math.min(TOTAL_ROWS, Math.round((i + perTick) / cells * TOTAL_ROWS)))} compared`;
      await sleep(12);
    }
    cursor.setAttribute('opacity', 0);
    status.textContent = `${fmt(TOTAL_ROWS)} rows · ${fmt(TOTAL_ROWS)} compared · sorting…`;
    await sleep(300);
    const top = dists.map((d, i) => [d, i]).sort((a, b) => a[0] - b[0]).slice(0, 10);
    for (let k = 0; k < 10; k++) {
      const [d, i] = top[k];
      cellEls[i].setAttribute('fill', '#f6e05e');
      slots[k].setAttribute('stroke', '#f6e05e');
      slotTxt[k].textContent = `#${k + 1}  d=${d.toFixed(3)}`;
      await sleep(reduceMotion ? 0 : 80);
    }
    status.textContent = `${fmt(TOTAL_ROWS)} rows · ${fmt(TOTAL_ROWS)} compared · 10 returned · exact`;
    running = false; $('#scan-play').disabled = false;
  });
}

// ---------------------------------------------------------------- 05 DiskANN-style greedy search
function annAnimation() {
  const svg = $('#ann-svg');
  const W = 520, H = 420, N = 70, K = 4;
  const rnd = mulberry32(7);
  const nodes = Array.from({ length: N }, () => ({ x: 30 + rnd() * (W - 60), y: 30 + rnd() * (H - 60) }));
  // kNN graph plus a few long-range edges (what makes DiskANN/HNSW navigable).
  const adj = nodes.map(() => new Set());
  nodes.forEach((p, i) => {
    nodes.map((q, j) => [Math.hypot(p.x - q.x, p.y - q.y), j]).sort((a, b) => a[0] - b[0]).slice(1, K + 1)
      .forEach(([, j]) => { adj[i].add(j); adj[j].add(i); });
  });
  for (let k = 0; k < 10; k++) { const i = Math.floor(rnd() * N), j = Math.floor(rnd() * N); if (i !== j) { adj[i].add(j); adj[j].add(i); } }
  // Entry point: the medoid.
  const entry = nodes.map((p, i) => [nodes.reduce((s, q) => s + Math.hypot(p.x - q.x, p.y - q.y), 0), i]).sort((a, b) => a[0] - b[0])[0][1];

  const edgesG = el('g', { stroke: '#273043', 'stroke-width': 1 }, svg);
  const edgeEls = {};
  nodes.forEach((p, i) => adj[i].forEach((j) => { if (i < j) edgeEls[`${i}-${j}`] = el('line', { x1: p.x, y1: p.y, x2: nodes[j].x, y2: nodes[j].y }, edgesG); }));
  const pathG = el('g', { stroke: '#f6e05e', 'stroke-width': 2.5, 'stroke-linecap': 'round' }, svg);
  const nodesG = el('g', {}, svg);
  const nodeEls = nodes.map((p) => el('circle', { cx: p.x, cy: p.y, r: 4.5, fill: '#4a5568' }, nodesG));
  nodeEls[entry].setAttribute('fill', '#7c9cff'); nodeEls[entry].setAttribute('r', 7);
  el('text', { x: nodes[entry].x + 10, y: nodes[entry].y + 4, fill: '#7c9cff', 'font-size': 11 }, svg).textContent = 'entry point';
  const query = el('g', { opacity: 0 }, svg);
  el('circle', { r: 8, fill: 'none', stroke: '#f6e05e', 'stroke-width': 2 }, query);
  el('circle', { r: 2.5, fill: '#f6e05e' }, query);
  const truth = el('circle', { r: 9, fill: 'none', stroke: '#68d391', 'stroke-width': 1.5, 'stroke-dasharray': '3 3', opacity: 0 }, svg);
  const hint = el('text', { x: 14, y: 22, fill: '#8b94a7', 'font-size': 11 }, svg);
  hint.textContent = `${N} vectors · each linked to ~${K} neighbours · click to search`;
  $('#ann-total').textContent = N;

  let busy = false;
  svg.addEventListener('click', async (e) => {
    if (busy) return; busy = true;
    const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
    const q = pt.matrixTransform(svg.getScreenCTM().inverse());
    query.setAttribute('transform', `translate(${q.x} ${q.y})`); query.setAttribute('opacity', 1);
    truth.setAttribute('opacity', 0); pathG.innerHTML = '';
    nodeEls.forEach((c, i) => { c.setAttribute('fill', i === entry ? '#7c9cff' : '#4a5568'); c.setAttribute('r', i === entry ? 7 : 4.5); });
    Object.values(edgeEls).forEach((l) => l.setAttribute('stroke', '#273043'));

    const dist = (i) => Math.hypot(nodes[i].x - q.x, nodes[i].y - q.y);
    const trueNearest = nodes.map((_, i) => i).sort((a, b) => dist(a) - dist(b))[0];

    // Greedy best-first with a small beam (DiskANN's search list), visited counter included.
    let cur = entry, visited = new Set([entry]);
    nodeEls[cur].setAttribute('fill', '#f6e05e');
    $('#ann-visited').textContent = visited.size; $('#ann-recall').textContent = '…';
    while (true) {
      await sleep(reduceMotion ? 0 : 260);
      let best = cur, bestD = dist(cur);
      for (const j of adj[cur]) {
        visited.add(j);
        nodeEls[j].setAttribute('fill', '#a0aec0');
        edgeEls[`${Math.min(cur, j)}-${Math.max(cur, j)}`]?.setAttribute('stroke', '#718096');
        if (dist(j) < bestD) { best = j; bestD = dist(j); }
      }
      $('#ann-visited').textContent = visited.size;
      if (best === cur) break;
      el('line', { x1: nodes[cur].x, y1: nodes[cur].y, x2: nodes[best].x, y2: nodes[best].y }, pathG);
      nodeEls[best].setAttribute('fill', '#f6e05e'); nodeEls[best].setAttribute('r', 6.5);
      cur = best;
    }
    truth.setAttribute('cx', nodes[trueNearest].x); truth.setAttribute('cy', nodes[trueNearest].y); truth.setAttribute('opacity', 1);
    const ok = cur === trueNearest;
    $('#ann-recall').textContent = ok ? 'yes ✓' : 'no — local optimum';
    $('#ann-recall').style.color = ok ? '#68d391' : '#fc8181';
    hint.textContent = ok
      ? `found the true nearest after visiting ${visited.size} of ${N} (${Math.round(visited.size / N * 100)}%)`
      : `stuck in a local optimum — real indexes widen the beam (search list) to recover recall`;
    busy = false;
  });
}

// ---------------------------------------------------------------- 06 pipeline diagram
// Shared SVG helpers for the flow diagrams (06 pipeline, 07 RAG).
function flowKit(svg, prefix) {
  svg.innerHTML = `<defs>
    <marker id="${prefix}a" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" fill="#637089"/></marker>
    <marker id="${prefix}q" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" fill="#f6e05e"/></marker>
  </defs>`;
  const box = (x, y, w, h, title, sub, color = '#273043') => {
    const g = el('g', {}, svg);
    el('rect', { x, y, width: w, height: h, rx: 10, fill: '#151b28', stroke: color, 'stroke-width': 1.5 }, g);
    el('text', { x: x + w / 2, y: y + (sub ? 26 : h / 2 + 5), fill: '#e6e9f0', 'font-size': 13, 'font-weight': 600, 'text-anchor': 'middle' }, g).textContent = title;
    if (sub) el('text', { x: x + w / 2, y: y + 46, fill: '#8b94a7', 'font-size': 11, 'text-anchor': 'middle', 'font-family': 'monospace' }, g).textContent = sub;
    return { x, y, w, h };
  };
  // Labels get a dark halo (paint-order) so they stay legible where they cross a path.
  const label = (x, y, text, anchor = 'middle') => el('text', { x, y, fill: '#8b94a7', 'font-size': 10, 'text-anchor': anchor, 'paint-order': 'stroke', stroke: '#0f131c', 'stroke-width': 5, 'stroke-linejoin': 'round' }, svg).textContent = text;
  const path = (d, cls) => {
    const p = el('path', { d, fill: 'none', stroke: cls === 'query' ? '#f6e05e' : '#637089', 'stroke-width': 1.5, 'marker-end': cls === 'query' ? `url(#${prefix}q)` : `url(#${prefix}a)`, 'stroke-dasharray': '6 5' }, svg);
    if (!reduceMotion) el('animate', { attributeName: 'stroke-dashoffset', from: 22, to: 0, dur: '1.2s', repeatCount: 'indefinite' }, p);
  };
  const arrow = (a, b, text, cls = 'build') => {
    const x1 = a.x + a.w, y1 = a.y + a.h / 2, x2 = b.x, y2 = b.y + b.h / 2;
    const mx = (x1 + x2) / 2;
    path(`M${x1} ${y1} C${mx} ${y1} ${mx} ${y2} ${x2} ${y2}`, cls);
    if (text) label(mx, (y1 + y2) / 2 - 8, text);
  };
  const heading = (x, y, text, color) => el('text', { x, y, fill: color, 'font-size': 11, 'font-family': 'monospace', 'letter-spacing': 1 }, svg).textContent = text;
  return { box, label, path, arrow, heading };
}

// ---------------------------------------------------------------- 06 pipeline diagram
function pipelineDiagram() {
  const svg = $('#pipeline-svg');
  const { box, label, path, arrow } = flowKit(svg, 'p');

  // Build-time row
  el('text', { x: 20, y: 24, fill: '#4fd1c5', 'font-size': 11, 'font-family': 'monospace', 'letter-spacing': 1 }, svg).textContent = 'BUILD TIME';
  const ml = box(20, 40, 150, 60, 'MovieLens CSVs', 'import');
  const tm = box(20, 120, 150, 60, 'TMDB API', 'enrich');
  const txt = box(230, 80, 170, 60, 'Composed text', 'BuildDocumentText');
  const ol = box(460, 80, 170, 60, 'Embedding model', data.model, '#7c9cff');
  const db = box(700, 40, 180, 140, 'SQL Server 2025', 'Movies.Embedding', '#4fd1c5');
  el('text', { x: 790, y: 118, fill: '#8b94a7', 'font-size': 10, 'text-anchor': 'middle', 'font-family': 'monospace' }, svg).textContent = `vector(${data.dimensions})`;
  el('text', { x: 790, y: 136, fill: '#8b94a7', 'font-size': 10, 'text-anchor': 'middle', 'font-family': 'monospace' }, svg).textContent = '+ Title, Year, Genres…';
  el('text', { x: 790, y: 160, fill: '#637089', 'font-size': 10, 'text-anchor': 'middle' }, svg).textContent = '(optional: DiskANN index)';
  arrow(ml, txt, 'title · genres · tags'); arrow(tm, txt, 'overview');
  arrow(txt, ol, 'text'); arrow(ol, { x: db.x, y: db.y + 20, w: 0, h: 60 }, `${data.dimensions} floats`);

  // Query-time row
  el('text', { x: 20, y: 214, fill: '#f6e05e', 'font-size': 11, 'font-family': 'monospace', 'letter-spacing': 1 }, svg).textContent = 'QUERY TIME';
  const uq = box(230, 200, 170, 50, '“lonely robot…”', 'user text', '#f6e05e');
  const res = box(920, 200, 160, 50, 'Top-10 results', 'ORDER BY distance', '#f6e05e');
  // query text → model (enters from below), model → DB (lower edge), DB → results
  path(`M${uq.x + uq.w} ${uq.y + 25} C${ol.x + 40} ${uq.y + 25} ${ol.x + 60} ${ol.y + ol.h + 30} ${ol.x + 60} ${ol.y + ol.h}`, 'query');
  label(ol.x + 10, uq.y - 2, 'embed once');
  path(`M${ol.x + ol.w} ${ol.y + 50} C${ol.x + ol.w + 35} ${ol.y + 50} ${db.x - 35} ${db.y + 120} ${db.x} ${db.y + 120}`, 'query');
  label(ol.x + ol.w + 35, ol.y + 75, 'query vector');
  path(`M${db.x + db.w / 2} ${db.y + db.h} C${db.x + db.w / 2} ${res.y + 25} ${res.x - 40} ${res.y + 25} ${res.x} ${res.y + 25}`, 'query');
  label(db.x + db.w / 2 + 50, res.y + 12, 'VECTOR_DISTANCE');
}

// ---------------------------------------------------------------- 07 RAG flow
function ragDiagram() {
  const svg = $('#rag-svg');
  const { box, label, path, arrow, heading } = flowKit(svg, 'r');
  const Y = '#f6e05e', T = '#4fd1c5', B = '#7c9cff';

  heading(16, 22, 'OFFLINE · once per document', T);
  const docs = box(16, 36, 110, 54, 'Documents', 'PDF, wiki, tickets');
  const embedA = box(172, 36, 84, 54, 'Embed', 'per chunk', B);
  const db = box(316, 36, 228, 84, 'SQL Server', 'Chunks', T);
  el('text', { x: 430, y: 104, fill: '#8b94a7', 'font-size': 10, 'text-anchor': 'middle', 'font-family': 'monospace' }, svg).textContent = 'Text · Embedding · Dept · ACL';
  arrow(docs, embedA, 'chunks');
  arrow(embedA, db, `vector(${data.dimensions})`);

  heading(16, 186, 'ONLINE · every question', Y);
  const user = box(16, 200, 120, 54, 'User asks', '"how do we…?"', Y);
  const embedQ = box(176, 200, 100, 54, 'Embed', 'one model call', B);
  const llm = box(385, 168, 90, 40, 'LLM', null, B);
  const answer = box(330, 240, 214, 54, 'Grounded answer', 'with citations', Y);
  arrow(user, embedQ, null, 'query');
  // query vector up into the DB; permissions are a plain WHERE on the same row
  path(`M${embedQ.x + embedQ.w} 227 C300 227 300 100 ${db.x} 100`, 'query');
  label(276, 150, 'WHERE user may read', 'end');
  label(276, 163, 'ORDER BY distance TOP 5', 'end');
  // top-k chunks straight down into the prompt, then the answer
  path(`M430 ${db.y + db.h} L430 ${llm.y}`, 'query');
  label(440, 150, 'top-5 chunks + question', 'start');
  path(`M430 ${llm.y + llm.h} L430 ${answer.y}`, 'query');
}

// ---------------------------------------------------------------- utils
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function escapeHtml(s) { return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]); }
function mulberry32(a) { return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
