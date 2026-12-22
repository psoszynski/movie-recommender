# Website review — movie-recommender interactive explainer

Read-only editorial, scientific, technical and visual review of `docs/` as it stood at
commit `75ed37b`. Evidence: full source inspection (`docs/index.html`, `docs/app.js`,
`docs/styles.css`, services, migrations, exports), rendered-site inspection via headless
Chrome at 1920×1080 / 1440×900 / 1366×768 / 390×844 (screenshots in
`/private/var/folders/.../cluster-research/review-shots/`), numerical audit against
`docs/data/*.json` and `research/cluster-analysis/`, and external verification of the
SQL Server / Qwen3 claims against Microsoft Learn and the Qwen3 model card.
No application file was modified for this review.

---

## 1. Executive summary

The site is **scientifically honest and technically sound** — arguably the most
credentialed part of the project — but as an *educational product* it currently reads as a
well-organised reference page rather than a guided journey. The two discoveries that make
this project worth visiting (genre structure recovered **without** genre labels; the
"two clusters" that turn out to be a writing-style axis) are buried: one in a table row
and one in a small sidebar collapsible. Meanwhile ~350 lines of unreachable demo code and
two stale documents (README §7, ARCHITECTURE §6) describe a website that no longer exists.

The fix is **editorial plus a few small interactive additions**, not a rewrite:

1. Re-cut the page as a question-driven journey whose climax is the two-cluster
   investigation, with each section ending in a hook to the next.
2. Promote the missing headline findings (81.0% any-shared-genre@10 vs a 48.3% random
   baseline; the 92.3%/0.0% encyclopaedic-lobe split) from table rows and collapsibles
   into the narrative and the chart.
3. Add four scripted "try it yourself" experiments that configure the existing universe
   (no new engine, no new data).
4. Restore the one lost demonstration that earns its place (the real-vector bar demo) and
   the hero's visual anchor; delete or explicitly retire the rest.
5. Repair the accuracy details a technical reviewer would catch first (incomplete schema
   card, dataset-dependent variance stated as a constant, unlabelled throughput estimate,
   stale README/ARCHITECTURE, mobile nav wrapping to 150 px, favicon 404).

None of this requires regenerating embeddings, rerunning benchmarks, adding a backend or
touching the database. All proposed changes are additive or editorial, and every one is
verifiable with the existing CDP harness (`tools/cdp-verify.mjs`, currently 111 checks)
extended case-by-case.

---

## 2. Current strengths

- **Numerical integrity.** Every displayed number is rendered from a data snapshot or the
  benchmark JSON at load time (`data-count`, `data-dims`, `#results-table`, chart); the
  page states this explicitly. Measured values, calculated values and illustrative
  diagrams are labelled apart (the ANN card carries an "illustrative — not measured here"
  pill; the honesty callout quantifies what the projection keeps).
- **Conceptual discipline.** The three-way distinction (exact 1998-d cosine / PCA-space
  neighbour search / DiskANN ANN indexing) is stated once, correctly, and kept apart in
  §03, §05 and the universe callouts. Cosine similarity is explicitly "a score, not a
  probability"; the query marker is explained as the centroid of its top-8, not the raw
  query vector. These are the exact mistakes most semantic-search write-ups make.
- **The universe itself.** Eight colour modes with stable global colour semantics,
  per-mode legends with visible-population counts, continuous perceptual gradients,
  800 ms wall-clock crossfades, genre filtering independent of colouring, dual datasets
  sharing one metadata block — all verified by a 111-check headless-Chrome harness
  against independently computed expectations, plus 21 offline math selftests.
- **Research preserved and reproducible.** `research/cluster-analysis/` carries the
  analyzer, findings JSONs, report and exporter with validation anchors; the site's
  collapsible explanation is correlational ("these are correlations, not causes"), which
  is exactly the right scientific tone.
- **Craft details.** `prefers-reduced-motion` respected throughout; `aria-label`s on the
  toolbar, charts and selects; `:focus-visible` outlines on controls; per-section
  try/catch so a WebGL failure cannot take the page down; hand-written SVG charts with
  `role="img"`; no build step, no runtime dependencies beyond three.js via import map.
- **Honest copy.** "Measure, don't assert", the unflattering paired CI (−12.3 pp), the
  "the projection is a picture, not a search space" line — this is portfolio-grade
  scientific voice already.

---

## 3. Critical weaknesses

Ordered by how much they cost the site with a first-time visitor or a technical reviewer.

1. **The story has no arc.** Sections answer "what is this page about?" in order
   (Problem → Data → Approach → Universe → Results → Conclusion), which is the order a
   *report* is written, not the order curiosity unfolds. The nine questions a learner
   actually has (how do I find a film I can't name? can a machine see meaning? what
   survives a 1998→3 projection? can genre be discovered unlabelled? why two lobes?)
   are scattered or absent. Nothing makes the reader want the next section.
2. **The best finding on the page is a table cell.** `any-shared-genre@10 = 81.0%`
   (content-only) against its random baseline of **48.3%** — the single most persuasive
   number for "removing structured metadata doesn't remove genre language from prose" —
   appears only as a row in the key-results table. The table's baseline row shows only
   the *first-genre* baseline (15.0%), so a reader cannot even compute the lift from
   what is displayed. The prose never mentions 81%.
3. **The two-cluster mystery — the most memorable discovery — lives in a collapsible.**
   A sidebar `<details>` under "View options". No section, no visual, no narrative. A
   five-minute visitor will never open it; a conference audience will never see it.
4. **Dead code and stale documentation describe a different website.**
   `docs/app.js` still carries eight demo functions (`heroBackground`, `embeddingDemo`,
   `distancePlayground`, `cosineMatrix`, `scanAnimation`, `annAnimation`,
   `pipelineDiagram`, `ragDiagram`) plus helpers (`sleep`, `mulberry32`) that are never
   called — the init list is `[vectorSpace, resultsSection]` — and they reference element
   IDs that no longer exist in `index.html`. README §7 and ARCHITECTURE §6 describe that
   older page (genre-colour checkbox, distance playground, scan animation, DiskANN
   animation, GitHub Pages publishing) in the present tense. For a portfolio piece this
   is the first thing a reviewer who reads the repo will notice.
5. **The hero is text in a void.** At ≥1440 px the right half of the first screen is
   empty (the animated background was removed with the old demos); the h1 wraps to three
   lines; the first visual the visitor meets is neither the data nor the universe.
6. **Mobile navigation is broken-ish.** At 390 px the sticky topbar wraps to **three
   rows ≈ 150 px tall** (brand / nav / nav / CTA), consuming ~18% of the viewport on
   every scroll position; the hero stat grid wraps 2+1; there is no skip-to-content link.
7. **The schema card is incomplete and slightly wrong.** It is captioned "what the EF
   migration created" but omits `TmdbId`, `MediaType`, `Source`, `EmbeddingText`,
   `EmbeddingModel`, and shows `RatingCount int NULL` where the model declares it
   non-nullable. A database reviewer spots this immediately.
8. **Two numeric claims are stated more absolutely than the data supports.**
   (a) The sidebar collapsible says the 3-D picture "keeps only ≈7% of the variance" —
   true for content-only (7.2%) but the default view is full metadata (8.5%), which the
   page itself displays two blocks away. (b) "~5 titles/s on an M-series Mac — a full
   pass takes ~50 min" is an unlabelled estimate (16,287 ÷ 5 ≈ 54 min) presented next to
   measured figures.
9. **The results chart tells half the experiment.** It plots exact-vs-PCA for the full
   corpus only; the paired A/B comparison — the controlled experiment — is table-only.
   Y-axis ticks are arbitrary fractions of the max (63/47/32/16%) instead of round
   values.
10. **Console noise and polish gaps.** No favicon → a 404 on every load (the only console
    error observed in a full pass); conclusion section has ~130 px of dead space above
    the footer; `movies.json` still exports four featured movies' full 1998-float vectors
    solely for the dormant demos (~60 KB of payload for code that never runs).
11. **Deployment story contradicted.** README says publish via GitHub Pages `/docs`;
    the repo actually deploys through an Azure Static Web Apps workflow
    (`app_location: docs`). Two contradictory publishing instructions.
12. **No scripted exploration.** The universe has excellent affordances (colour modes,
    filters, datasets, pinning) but no guided path through them; a first-time visitor
    sees a confetti ball and six query buttons with no idea what to *look for*.

---

## 4. Proposed new website structure

Keep the six-section skeleton and the existing visual system; re-cut the *content order*
and the *climax*. Each section ends with a one-line hook into the next. Numbering follows
the existing `.step` chips.

| # | Section (id) | Question it answers | Content moves |
|---|---|---|---|
| 00 | **Hero** (`#top`) | What is this, in one breath? | Keep. Add a faint real-data visual anchor (see §8) and a "what you'll see" chip row: *16,287 real vectors · one measured surprise · one unlabelled discovery*. |
| 01 | **The question** (`#problem`) | How do you find a film you can't name? | Keep, tightened: the WALL·E example stays; cut the five-bullet list to three; move the corpus-at-a-glance card here as the only stats block before the universe. |
| 02 | **From text to numbers** (`#embed`) | How can a computer represent meaning numerically? | **Restore** the simplified vector-bar demo (real 1998 floats of four featured titles, provider note Ollama ↔ Azure AI Foundry). This is the lost educational core; §02's pipeline card moves down and shrinks to a one-line strip. |
| 03 | **One engine, one query** (`#data` + `#approach` merged) | How does a relational database search thousands of vectors — and what do "approximate" and "index" really mean? | Merge current §02 (pipeline, sources, schema, config) and §03 (exact vs PCA vs ANN). The three-concept callout becomes this section's closer. Schema card corrected (see §7). |
| 04 | **The universe** (`#universe`) | What does 1998 dimensions look like when squashed to three? | Keep as-is structurally; **add** the guided-experiment strip (four chips + caption + reset) inside the left sidebar top or above the canvas; move the two-cluster collapsible *out* (it becomes §06) leaving a pointer. |
| 05 | **What the benchmark proves** (`#results`) | Can an embedding model discover genre without ever seeing genre labels? | Restructure around Experiment A/B: paired table first (it is the headline), chart second with a content-only series added, prose rewritten around 51.9% vs 15.0%, **81.0% vs 48.3%**, Jaccard 0.406 vs 0.166, −12.3 pp paired CI. ANN illustration card stays at the end, labelled illustrative. |
| 06 | **The two-cluster mystery** (`#mystery`) | Why do some genres appear to split in two — and what is it really? | **New section.** Narrative: observation → hypotheses → investigation → verdict (writing style, with source/length/decade/popularity confounds), using the confirmed numbers (2,476 Action titles; 619 encyclopaedic; 92.3% vs 0.0% lobe split; silhouette 0.027 vs 0.459). Ends with the engineering-lessons bridge. |
| 07 | **Lessons for real systems** (`#lessons`) | What does this teach us about building semantic search? | **New, short.** Enterprise docs / tickets / RAG paragraph + the restored simplified RAG flow diagram; boilerplate-and-style influence on retrieval; metadata selection and model-evaluation takeaways. |
| 08 | **Conclusion** (`#conclusion`) | Where do I go from here? | Keep takeaways (add one: "the data had a story the model told us") + CTA card. |

Progressive disclosure is already the page's native pattern (`<details>`, pills, callouts);
the re-cut simply puts the *advanced* material (paired CIs, silhouette values, MRL
truncation detail) behind those patterns and keeps the *introductory* path question-led.

---

## 5. Section-by-section recommendations

Format per item: **why it matters · impact · complexity · regression risk · class.**
Classes: `Essential` (do first), `High value`, `Optional`, `Avoid`.

### Hero
- **H1 — give the first screen a visual anchor.** *Why:* a portfolio site's first
  impression is its thesis; right now the thesis is three paragraphs of copy beside
  empty space. *Impact:* high (first impression, cinematic identity). *Complexity:* low —
  revive the dormant `heroBackground()` starfield at ~40% opacity behind the text
  (already written, already reduced-motion-aware), or a CSS-only faint nebula gradient.
  *Risk:* trivial (decorative, no data). *Class:* **High value**.
- **H2 — one-line promise above the fold.** *Why:* "end to end" is abstract; the visitor
  should see the payoff immediately. *Impact:* medium. *Complexity:* trivial (copy).
  *Risk:* none. *Class:* **High value**.

### 01 Problem
- **P1 — cut the bullet list from five to three.** *Why:* the list repeats §03's points
  (geometric fix, then it's just SQL) before they are earned. *Impact:* medium (pacing).
  *Complexity:* trivial. *Risk:* none. *Class:* **High value**.
- **P2 — keep the WALL·E anecdote verbatim.** It is the page's best 15 seconds.
  *Class:* keep.

### 02 Data / 03 Approach (merged)
- **D1 — restore the vector-bar demo here (simplified).** *Why:* it is the only
  demonstration that shows the *actual* numbers behind the claims (1998 floats of real
  titles), and the data is already exported (`featured`). *Impact:* high (the "how can a
  computer represent meaning" question finally gets an artifact). *Complexity:* medium —
  the function exists; re-add ~30 lines of markup and call it from the init list; drop
  the provider-tab widget or keep it as two static code cards. *Risk:* low (isolated
  section; init loop already isolates failures). *Class:* **High value**.
- **D2 — correct the schema card.** *Why:* it claims to be the migration's output and
  isn't (5 missing columns; `RatingCount` nullability). *Impact:* medium (credibility
  with the exact audience this site targets). *Complexity:* trivial. *Risk:* none.
  *Class:* **Essential**.
- **D3 — label the throughput figure as an estimate** ("measured ≈5 titles/s on an
  M-series Mac; full pass ≈55 min, estimate") or delete it. *Impact:* low-medium.
  *Complexity:* trivial. *Risk:* none. *Class:* **Essential**.
- **D4 — shrink the pipeline to a one-line strip inside the merged section.** *Why:* the
  four-step card currently opens §02 with process before purpose. *Impact:* medium
  (pacing). *Complexity:* trivial (CSS/markup move). *Risk:* none. *Class:* **Optional**.
- **D5 — keep the three-concept callout exactly as is.** It is the section's best
  paragraph. *Class:* keep.

### 04 Universe
- **U1 — add the guided-experiment strip (four chips + caption + reset).** See §6.
  *Impact:* high (turns a toy into a lab). *Complexity:* medium (state setters already
  exist and are idempotent; wiring + caption UI). *Risk:* low — additive controls only;
  CDP harness gains four cases. *Class:* **High value**.
- **U2 — move the two-cluster collapsible out of the sidebar** into new §06, leaving a
  one-line pointer ("see §06"). *Why:* a 4-paragraph investigation is not sidebar
  material; keeping a stub preserves discoverability. *Impact:* medium. *Complexity:*
  trivial. *Risk:* none (the CDP hover/legend checks don't touch it). *Class:* **High
  value**.
- **U3 — make the honesty callout dataset-aware** ("keeps 8.5% here; 7.2% in
  content-only"). *Why:* the callout already reads `#space-var` live for the variance —
  extend the same element to name both datasets. *Impact:* low. *Complexity:* trivial.
  *Risk:* none. *Class:* **Essential** (accuracy).
- **U4 — optional "scientific viewing" toggle** (uniform point size, no size encoding,
  orthographic camera). *Why:* some viewers want the raw geometry. *Impact:* low for the
  main audience; the size-encoding is deliberate and explained. *Complexity:* medium
  (camera swap + uniform-size path through the existing buffers). *Risk:* medium (touches
  the render path the 111-check harness guards). *Class:* **Optional** — only if §6–§8
  land first and time remains.
- **U5 — favicon.** *Why:* removes the only console error on every load. *Complexity:*
  trivial (inline SVG data-URI link or 1 KB file). *Risk:* none. *Class:* **Essential**.

### 05 Results
- **R1 — restructure prose around the A/B experiment and surface 81.0% vs 48.3%.**
  *Why:* it is the controlled comparison the whole project is built around; currently the
  prose discusses only the full-corpus purity. *Impact:* high (the section's thesis).
  *Complexity:* low (copy + two more table rows: any-shared baseline 48.3%, Jaccard
  baseline 0.166 — both already in the JSON). *Risk:* none (table is data-driven).
  *Class:* **Essential**.
- **R2 — add a content-only series to the purity chart** (third bar per k, or a
  dataset toggle). *Why:* the chart currently proves only "PCA loses purity"; the
  experiment's point is A vs B. *Impact:* medium-high. *Complexity:* medium (chart code
  is hand-rolled SVG; one more bar group + legend entry). *Risk:* low-medium (chart has
  no CDP coverage yet — add two assertions). *Class:* **High value**.
- **R3 — round the y-axis ticks** (0/20/40/60%). *Why:* 63/47/32/16% reads as noise.
  *Complexity:* trivial. *Risk:* none. *Class:* **Optional**.
- **R4 — keep the ANN illustration card and its honesty pill verbatim.** *Class:* keep.

### 06 Two-cluster mystery (new)
- **M1 — build the section** (see §4 table and §7C for the exact numbers and the
  correlational wording that must survive). *Why:* it is the project's most original
  contribution and its most teachable moment about embedding artefacts. *Impact:* high
  (memorability, conference value). *Complexity:* medium — mostly editorial; optionally
  two small static SVGs (lobe sketch; confounding web). *Risk:* none if built from the
  preserved report; add CDP text assertions. *Class:* **High value**.
- **M2 — end it with the bridge to §07** ("what this means for your documents").
  *Class:* keep as written above.

### 07 Lessons (new)
- **L1 — four short paragraphs** (enterprise docs & tickets; RAG chunking; preprocessing
  and boilerplate; metadata selection & model evaluation), each tied to a measured
  finding on this page. *Impact:* medium-high (the "so what" for professionals).
  *Complexity:* low (copy; optionally revive `ragDiagram()` simplified). *Risk:* none.
  *Class:* **High value**.

### 08 Conclusion
- **C1 — add the missing takeaway** ("the corpus had a story the embeddings told us —
  and only measurement found it"). *Complexity:* trivial. *Class:* **Optional**.
- **C2 — remove the ~130 px dead space above the footer.** *Complexity:* trivial.
  *Class:* **Optional**.

### Global
- **G1 — fix README §7 and ARCHITECTURE §6** to describe the current page (Colour-by
  modes, guided experiments, merged sections) and the real deployment (Azure SWA,
  `app_location: docs`); delete the GitHub Pages instruction or mark it historical.
  *Why:* stale docs in a portfolio repo undermine every claim on the page. *Impact:*
  medium (repo credibility). *Complexity:* low. *Risk:* none. *Class:* **Essential**.
- **G2 — delete the eight dormant demo functions and their helpers** *or* retire the two
  that §6 restores and delete the rest in the same commit; keep `featured` in the export
  only while the bar demo lives. *Why:* 350 lines of unreachable code plus payload for
  code that never runs. *Impact:* medium (maintainability; app.js is 1,370 lines and
  growing). *Complexity:* low. *Risk:* low — verify with `node --check` + CDP boot +
  selftest. *Class:* **Essential** (for the ones not restored).
- **G3 — module split is NOT recommended yet.** `app.js` at 1,370 lines is manageable;
  splitting into ES modules adds import-order risk for zero user-visible gain at this
  size. Revisit past ~2,500 lines. *Class:* **Avoid** (for now).
- **G4 — add a skip-to-content link** before the topbar. *Complexity:* trivial.
  *Class:* **Optional**.
- **G5 — mobile topbar: hide the section nav below ~700 px** (keep brand + GitHub CTA on
  one row); the page is one scroll — in-page nav earns little on a phone. *Impact:*
  medium (mobile first impression). *Complexity:* trivial (one media query). *Risk:*
  none. *Class:* **Essential**.

---

## 6. Proposed interactive demonstrations

All four reuse the existing universe engine and its state setters
(`applyDataset`, `setColorMode`, genre hide/show, `pin`, `runQuery`) — no new visualisation,
no duplicated engine, no new data. UI: a compact "Try it yourself" strip (four chips) with
a one-line caption under it and a **Reset** that restores the documented defaults
(full dataset, Genre mode, no filters, no pin, auto-rotate as the user left it).

- **E1 — Discover hidden genres.** *Steps:* switch to **Content only** → set **Colour
  by: None** → after a beat reveal **Genre**. *Caption:* "No genre labels went into these
  vectors. Now colour them by genre — the lobes were never told apart." *Why it matters:*
  makes the unlabelled discovery tangible in 10 seconds. *Complexity:* low (three state
  calls + caption). *Risk:* low. *Class:* **High value**.
- **E2 — Investigate the mysterious clusters.** *Steps (Next-button walkthrough):*
  hide every genre except **Action** → **Colour by: None** → **Overview writing style**
  → **Data source** → **Overview length**. *Caption per step:* "the small lobe is the
  encyclopaedic introductions" / "…which are mostly MovieLens" / "…and mostly longer".
  *Why:* the single most memorable demonstration the research supports; each switch is
  already a one-line state call. *Complexity:* medium (step machine + captions). *Risk:*
  low (genre-filter + colour-mode paths are the best-tested ones). *Class:* **High
  value**.
- **E3 — See what PCA throws away.** *Steps:* pin a curated movie whose true 1998-d
  neighbours sit far apart in 3-D (pick from the export: a movie whose 3-D nearest
  neighbours differ from its exported `nn` list) → caption: "the lines are true
  1998-d neighbours — notice how scattered they look here." *Why:* turns the honesty
  note into an experience. *Complexity:* low (one curated id + `pin()`). *Risk:* low.
  *Class:* **High value**.
- **E4 — Watch metadata change the ranking.** *Steps:* run a semantic example →
  caption invites switching datasets → on switch, show a two-line delta ("3 of the top 8
  changed places") computed client-side from the two datasets' `top` lists. *Why:* makes
  the A/B experiment physical. *Complexity:* medium (delta computation + caption).
  *Risk:* low. *Class:* **Optional** (E1–E3 carry the idea).

Implementation notes: expose the step machine inside `vectorSpace()` (the setters are in
scope); keep the strip out of the CDP-critical invariants by asserting the *defaults* are
untouched until a chip is clicked; add one CDP case per experiment (state hashes + caption
text). Total new code ≈150 lines, no new dependencies.

---

## 7. Scientific corrections and missing findings

### A. Verified-correct (keep unchanged)
- 16,287 titles / 1,998 dims / 98% overviews (15,992 ÷ 16,287 = 98.2%) — match the export.
- `vector(1998)` = 7,992 bytes; **1998 is exactly SQL Server's float32 vector ceiling**
  (Microsoft Learn: "float32 supports up to 1,998 dimensions") — the page's "MRL-truncated
  from the model's native 4096 to fit the float32 column ceiling" is accurate and
  externally verifiable (Qwen3-Embedding-8B: 4096 native, MRL 32–4096; `EmbedService`
  passes `Dimensions = 1998` so Ollama truncates and re-normalises).
- `VECTOR_DISTANCE` GA / `VECTOR_SEARCH` + vector indexes **preview** in SQL Server 2025 —
  the page's preview labelling is correct.
- Two-cluster numbers: Action 2,476 content-only titles, 619 encyclopaedic; lobe split
  92.3% vs 0.0% ("X is a YEAR … film"); full-space silhouette 0.027 vs 3-D 0.459;
  per-source encyclopaedic mix ML 34.6% / TMDB 0.3%. All match
  `research/cluster-analysis/research-report.md`.
- Benchmark table values (51.9 / 51.3 / 39.0 purity@10; 92.7 / 92.5 / 81.0 any-shared;
  0.538 / 0.535 / 0.406 Jaccard; 8.5 / 8.5 / 7.2% variance; 1.6 / 1.6 / 1.4%
  preservation; −12.3 pp paired) match `genre-discovery.json` exactly.

### B. Corrections required
1. **Variance claim:** "≈7% of the variance" (sidebar collapsible) is dataset-specific.
   State "7.2% content-only / 8.5% full" or bind to `#space-var`. *Class:* **Essential**.
2. **Schema card:** complete the column list (add `TmdbId`, `MediaType`, `Source`,
   `EmbeddingText`, `EmbeddingModel`) or re-caption as "excerpt"; fix `RatingCount`
   nullability. *Class:* **Essential**.
3. **Throughput:** mark "~5 titles/s / ~50 min" as an estimate (or recompute: ≈54 min).
   *Class:* **Essential**.
4. **Baseline completeness:** the table shows only the first-genre random baseline; add
   the any-shared (48.3%) and Jaccard (0.166) baselines that are already in the JSON.
   *Class:* **Essential**.
5. **README §7 / ARCHITECTURE §6 / Pages-vs-SWA:** rewrite to the current page and the
   real deployment. *Class:* **Essential**.

### C. Missing findings to incorporate (all measured, all preserved)
1. **81.0% any-shared-genre@10 (content-only) vs 48.3% random baseline** — the headline
   for "removing structured genre metadata does not remove genre language from
   overviews". Currently absent from prose and chart. *Class:* **Essential**.
2. **Mean Jaccard@10 0.406 vs baseline 0.166** — the multi-label version of the same
   point. *Class:* **High value**.
3. **The two-cluster investigation as a narrative** (observation → hypotheses → verdict →
   confounds), with the 92.3%/0.0% lobe split, the 619/2,476 anchors, and the explicit
   "correlations, not causes" limitation. *Class:* **High value**.
4. **Neighbour preservation@10 = 1.4–1.6%** stated next to "≈40.7% PCA-space purity" —
   the paradox in one sentence: broad genre structure survives the projection; exact
   neighbourhoods almost never do. (Both numbers are already on the page but not
   juxtaposed.) *Class:* **High value**.
5. **Style is text, not provenance:** the *Prometheus* counter-example (MovieLens title
   with a teaser overview sitting in the encyclopaedic lobe's neighbour region) — one
   sentence that pre-empts "so it's just a source flag?" *Class:* **Optional**.
6. **10-NN coherence 0.922 under the 3-D partition vs 0.564 null** — the axis is locally
   real, globally diffuse; one sentence in §06. *Class:* **Optional**.

### D. Wording guards to preserve (already correct — do not regress)
- similarity = 1 − distance is "a score, not a probability";
- PCA variance is never offered as semantic accuracy;
- genre agreement is never offered as complete retrieval quality;
- title search is labelled substring; the query marker is labelled the centroid of its
  top-8; DiskANN carries no invented numbers;
- British spelling ("Colour by", "encyclopaedic", "normalisation") is internally
  consistent — keep it consistent, do not mix.

---

## 8. Visual design recommendations

The cinematic dark identity (near-black `#0b0e14`, single accent pair, mono details,
astronomical point cloud) is cohesive and should be **preserved**, not replaced. The
improvements are in hierarchy and emptiness, not palette.

- **V1 — hero visual anchor.** Revive `heroBackground()` (dormant, reduced-motion aware)
  behind the hero copy at low opacity, or a CSS radial "nebula". *Why:* the first screen
  currently has no image of anything; the product *is* a picture of 16k vectors. *Impact:*
  high. *Complexity:* low. *Risk:* trivial. *Class:* **High value**.
- **V2 — mobile topbar collapse** (see G5): one row, brand + CTA; nav hidden < 700 px.
  *Class:* **Essential**.
- **V3 — results chart: add the B series + round ticks** (see R2/R3). *Class:* **High
  value** / *Optional* respectively.
- **V4 — conclusion dead space** (~130 px above the footer at 1440×900): let the section
  end where its content ends. *Complexity:* trivial. *Class:* **Optional**.
- **V5 — skip link + focus order** (G4). *Class:* **Optional**.
- **V6 — favicon** (U5). *Class:* **Essential**.
- **V7 — scientific viewing mode** (U4): uniform point sizes, no fog, orthographic
  camera. *Recommendation:* **Optional, last.** The perspective + rating-count size
  encoding is deliberate and explained on the page; an orthographic mode mainly helps a
  niche viewer, and it touches the render path the 111-check harness guards. If a
  conference "presentation comfort" toggle is wanted later, uniform-size-only (no camera
  swap) is the cheap 80% version.
- **V8 — do NOT add:** card grids beyond the current two/three-column patterns,
  decorative gradients, scroll-jacking, parallax, marketing copy. The page's restraint is
  part of its credibility; every addition above is either data, narrative or one control.

---

## 9. Restoring the previous demonstrations

Verdict per dormant function (all currently unreachable; IDs absent from `index.html`):

| demo | verdict | reason |
|---|---|---|
| `heroBackground()` starfield | **Restore** (simplified, behind hero) | gives the first screen its missing visual anchor; already reduced-motion aware; ~35 lines. |
| `embeddingDemo()` vector bars + featured picker | **Restore** (simplified, new §02) | the only demo showing the *real* 1998 floats; data already exported; answers the page's second question. Drop the provider-tab widget (two static code cards suffice). |
| `ragDiagram()` | **Restore** (simplified, new §07) | RAG is in the stated audience list; a two-row offline/online flow is 30 lines of SVG. |
| `cosineMatrix()` | **Optional** | a 4×4 heatmap of real featured vectors is cheap and honest; low narrative value on its own. |
| `distancePlayground()` (drag two vectors) | **Redesign → simplify or drop** | dragging 1998-d vectors on a 2-D canvas invites misreading; if kept, re-caption as "two components of real vectors", never "the vectors". |
| `scanAnimation()` (exact scan) | **Drop** | §03's prose + the pipeline strip carry the idea; an animation implies performance claims the page refuses to make. |
| `annAnimation()` | **Drop** | the static, explicitly-illustrative SVG in §05 is the honest version; an *animated* ANN implies measured behaviour this repo never measured. |
| `pipelineDiagram()` | **Drop** | duplicates the static HTML pipeline card (and the merged §03 strip). |
| helpers `sleep()`, `mulberry32()` | **Delete** with whichever demos are dropped | only the dormant functions use them. |

While the bar demo lives, keep `featured` in `movies.json`; if it is ever dropped, remove
the four featured vectors from the export in the same change (they exist only for it).

---

## 10. Prioritised implementation roadmap

Each phase is independently shippable and verifiable (existing `selftest` + extended
`tools/cdp-verify.mjs`; screenshots at 1366×768 / 1440×900 / 1920×1080 / 390×844).

**Phase 1 — accuracy & credibility (Essential; ~½ day)**
1. Schema card columns + nullability (D2).
2. Variance claim made dataset-aware (U3/B1); throughput labelled estimate (D3).
3. Table: add any-shared + Jaccard random-baseline rows (B4/R1); prose surfaces
   81.0% vs 48.3% and the preservation/purity paradox juxtaposition (C4).
4. Favicon (V6); mobile topbar collapse (V2/G5).
5. README §7 + ARCHITECTURE §6 + deployment story rewritten (G1/B5).
*Verification:* CDP table/legend assertions + one mobile screenshot per size; selftest.

**Phase 2 — the story (High value; ~1 day)**
6. New §06 "The two-cluster mystery" (M1) + sidebar collapsible reduced to a pointer (U2).
7. New §07 "Lessons for real systems" + simplified RAG diagram (L1).
8. Results section re-cut around A/B (R1/R2, chart B series optional).
9. Hero anchor (V1/H1/H2) + §01 trim (P1).
*Verification:* CDP text assertions for the new sections' numbers; screenshots.

**Phase 3 — the lab (High value; ~1 day)**
10. Guided-experiment strip E1–E3 (+E4 optional) with captions + reset (U1/§6).
11. Restore simplified `embeddingDemo()` as §02 (D1).
*Verification:* four new CDP cases (state hashes after each chip/step); hover/pin
invariance re-run.

**Phase 4 — hygiene (Essential/Optional; ~½ day)**
12. Delete dropped dormant functions + helpers (G2); keep restored ones.
13. Optional: skip link, conclusion spacing, rounded chart ticks, cosine-matrix mini-demo.
*Verification:* `node --check`, CDP full matrix (111 checks + new), selftest 21/21.

**Explicitly out of scope:** embedding regeneration, benchmark reruns, PCA changes,
database writes, backend addition, module splitting (G3), deployment.

---

## Appendix — evidence used

- Rendered-site screenshots at 1920×1080, 1440×900, 1366×768, 390×844 (per section) and
  a mobile sticky-header probe: `…/cluster-research/review-shots/`.
- Numerical audit: `docs/data/movies.json` (count 16,287; dims 1,998; featured 4×1998),
  `docs/data/genre-discovery.json` (all table values incl. baselines 15.0 / 48.3 / 0.166),
  `docs/data/writing-style.json` anchors, `research/cluster-analysis/research-report.md`
  (92.3%/0.0%; silhouettes 0.027/0.459; 619/2,476; Prometheus counter-example).
- External: Microsoft Learn (vector type float32 ceiling 1,998; `VECTOR_DISTANCE` GA;
  `VECTOR_SEARCH`/indexes preview in SQL Server 2025), Qwen3-Embedding model card
  (4096 native, MRL 32–4096).
- Existing verification: `tools/cdp-verify.mjs` 111/111; `dotnet run -- selftest` 21/21.
- One console error observed in a full load pass: favicon 404 (no favicon in `docs/`).