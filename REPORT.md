# Movie Recommender — Investigation Report

**Date:** 2026-12-21 · **Method:** read-only inspection of source, config and exported data. No files were modified by the investigation.

## 1. Project overview

A .NET 11 CLI that builds a semantic movie/TV recommender on real data:

- **Data:** MovieLens `ml-latest-small` + popular TMDB movies/series — 16,287 embedded titles (`docs/data/movies.json`).
- **Pipeline:** `import → enrich → embed → query`, each step idempotent ("NULL means not done yet").
- **Stack:** EF Core 11 + SQL Server 2025 native `vector(768)` columns, Ollama embeddings, three.js explainer page in `docs/`.

## 2. Embedding configuration

| Item | Value | Source |
|---|---|---|
| Model | `nomic-embed-text` | `Models/Entities.cs:101–106` (`EmbeddingConfig`) |
| Dimensions | 768 (`vector(768)` column) | same; `Services/EmbedService.cs:79–81` validates |
| Inference provider | Ollama, local `http://localhost:11434`, via `OllamaSharp`'s `OllamaApiClient` behind `IEmbeddingGenerator<string, Embedding<float>>` (Microsoft.Extensions.AI) — swappable to Azure OpenAI with a one-line DI change | `Program.cs:26–29` |
| Vector database | SQL Server 2025 (Docker `mcr.microsoft.com/mssql/server:2025-latest`, container `vector-demo-sql`); cosine search via `EF.Functions.VectorDistance("cosine", …)` — exact brute-force scan (~9 ms for 10k rows); DiskANN available in preview | `docker-compose.yml:4–17`, `ARCHITECTURE.md` |
| Embedding input text | Asymmetric prefixes. **Document:** `search_document: ` + title + `(year)` + `. Genres: …` + `. Tags: <top-5>` + `. <overview>` (composed metadata, not overview alone). **Query:** `search_query: ` + user text | `Services/EmbedService.cs:30–31, 100–116` |

Staleness handling: the exact embedded text is stored in `Movies.EmbeddingText`; rows are re-embedded only when it differs from the freshly composed text (`EmbedService.cs:54–65`).

## 3. 3D visualisation architecture

Two-part system: a **C# export step** computes everything offline into a static JSON snapshot; the **browser page only renders** pre-computed coordinates.

### 3.1 Dimensionality reduction
**PCA (768 → 3)** implemented by hand as **power iteration with deflation** — no SVD, no clustering library. Mean-centred data, deterministic start vector (`new Random(42)`), 60 iterations per component, residual deflation between components.
Source: `Services/VizExportService.cs:157–198` (`PrincipalComponents`); comment at 157–158 notes a real pipeline would use proper SVD.

### 3.2 Where 3D coordinates are calculated
**Offline, in .NET** at `dotnet run -- export-viz`:
1. load stored embeddings (`VizExportService.cs:37–54`)
2. centre by per-dimension mean (57–66)
3. extract 3 principal components (68)
4. project by dot product (69–70, 200–201)
5. rescale into a unit cube with one shared aspect-preserving factor (`NormaliseToUnitCube`, 71, 204–220)
6. serialise to `docs/data/movies.json` (`p` field, 4-decimal rounding, 144)

The browser performs no reduction — `docs/app.js:176` simply does `pos.set(m.p, i * 3)`.

### 3.3 Source of the coordinates
**The original stored 768-d embeddings** — `x[i] = rows[i].Embedding.Memory.ToArray()` (`VizExportService.cs:53–54`), read straight from the `vector(768)` column.

### 3.4 Variance retained
Exported snapshot: `explainedVariance: [0.0425, 0.0287, 0.0274]` → **≈ 9.9% total** (`docs/data/movies.json`; computed at `VizExportService.cs:189`, logged at 153–154).
⚠️ `docs/index.html:184` contains a hard-coded **11.6%** placeholder, overwritten at runtime with the true value (`docs/app.js:149`). The "Honesty note" (`index.html:183–188`) openly states the information loss.

### 3.5 Colouring
**First genre only** decides colour: `m.g.split('|')[0]` mapped through the 19-entry `GENRE_COLORS` palette (`docs/app.js:18–25, 175–180`). Point **size** encodes popularity: `0.012 + min(ratingCount, 300)/300 × 0.03` (181). Search/pin dims unrelated points to 18% brightness (`recolor`, 241–254).

### 3.6 Multiple genres
Only the first pipe-separated genre affects colour; the full list is displayed as text in tooltip/pinned panel (`app.js:264, 371`). Legend counts by first genre (174–178, 221–226). No blending.

### 3.7 Clustering / forces / manual adjustments
**None for movie positions** — pure linear PCA + unit-cube rescale; no force-directed layout, no clustering, no jitter.
The single positional adjustment: **query markers** are drawn at the **centroid of their 8 nearest matches' 3-D coordinates**, not at the projected query vector, to compensate for the query/document "modality gap" that PCA exaggerates (`VizExportService.cs:107–113`).

### 3.8 Query projection
The 6 sample queries (`VizExportService.cs:25–33`) are embedded with the same model (`EmbedQueryAsync`, same `search_query:` prefix, line 98) and their top-8 found by cosine in full 768-d (100–105). The drawn marker is the **mean of the 8 matches' projected coordinates** (110–111) — the projection of their mean vector, *not* the query's own projection. The browser title-search box is plain substring highlighting (`app.js:296–318`), no embedding.

### 3.9 Nearest neighbours
**Always the original 768-d space.** Per-movie top-5: exact O(n²) cosine over all pairs at export time, parallelised (`VizExportService.cs:73–92`), stored in the `nn` field (145). Query top-8: same full-space cosine (100–105). The 3-D neighbour lines connect these true neighbours (`app.js:237, 261`); the page states the lines use full vectors, not the 3-D picture (`index.html:186`).

### 3.10 Frontend technologies
- **three.js 0.170.0** via import map from jsDelivr CDN + **OrbitControls** addon (`docs/index.html:10–17`, `docs/app.js:4–5`)
- **WebGL** (`THREE.WebGLRenderer`) with a custom **ShaderMaterial** point cloud — size attenuation, soft circular sprites (`app.js:189–201`)
- **Raycaster** picking for hover/click (`app.js:231–232, 363–365`)
- All other sections are **hand-written SVG**; plain CSS; **no build step, no framework**
- Data: single **5.2 MB JSON** snapshot, 16,287 titles

## 4. Comparison with Semantic Universe (`../glimmer_tests/opencode-qwen4-3d`)

Both projects share the same philosophy (honest PCA, full-space neighbours), making them natural comparison subjects:

| Aspect | movie-recommender | Semantic Universe |
|---|---|---|
| PCA location | Offline C# at export (`VizExportService.cs`) | Live in browser, per model (`js/math/pca.js`) |
| PCA method | Power iteration + residual deflation, `Random(42)`, 60 iters | Power iteration + **Gram–Schmidt** deflation, `mulberry32(31337)`, 80 iters; plus equivalent **sample-space Gram-matrix** path for d > 2048 (`fitPCAGram`) — needed for qwen3-embedding:8b at 4096-d |
| Compute model | Pre-computed static JSON (16,287 real titles) | Runtime Ollama embedding of 320 docs, cached in localStorage/IndexedDB (`js/embeddings/manager.js`) |
| Rendering | three.js / WebGL shaders | **Zero-dependency Canvas 2D** — sprite particles, painter's-algorithm depth sorting, custom orbit camera (`js/visualization/`) |
| Models | Single (nomic-embed-text, 768-d) | 3 neural models (nomic 768 / bge-m3 1024 / qwen3-embedding:8b 4096) + deterministic 24-d simulated embedder, morph animations, per-model prefix conventions (`js/config.js:46–68`) |
| Colours | First MovieLens genre (19-way palette) | 6 curated semantic categories with category⇄monochrome crossfade (`js/data/documents.js:22–51`) |
| Query marker | Centroid of top-8 matches' projections (`VizExportService.cs:107–113`) | The query **itself projected through the fitted PCA** (`state.query.p3`, `js/main.js:100–122`) — a more faithful choice worth contrasting |
| Neighbours | Full-space cosine (same principle) | Full-space cosine (`js/search/retrieval.js:rankByCosine`) |
| Variance honesty | ~9.9% reported | Reports 16–19%, plus benchmark showing PCA-3D **neighbour preservation is only 24–31%** (`docs/embedding-model-comparison.md`) |

**Comparison angles:**
1. **Query-placement strategy** — centroid-of-matches vs. true projection; the existing benchmark could be re-run on the movie corpus.
2. **PCA implementation variants** — deflation strategy and the Gram-matrix path for high-dimensional models (the C# version has no equivalent for d > 768).
3. **Offline snapshot vs. live browser pipeline** — 5.2 MB static export vs. runtime embedding + IndexedDB caching.
4. **WebGL vs. Canvas 2D** rendering of the same point-cloud concept, incl. depth cueing at 16k+ points.
5. **Evaluation methodology** — the purity/silhouette/neighbour-preservation benchmark applied to the movie data.

## 5. Observations and opportunities

- **Variance placeholder drift:** the hard-coded "11.6%" in `index.html:184` differs from the exported data's ~9.9%; it is overwritten at runtime, but the stale literal could mislead readers of the source.
- **Query marker semantics:** drawing queries at the centroid of their matches is a deliberate, documented compromise; projecting the query vector itself (as Semantic Universe does) would be more faithful but would exaggerate the modality gap in 3-D.
- **No high-dimensional PCA path:** power iteration on the 768×768 covariance is fine here, but the project would need the Gram-matrix approach for larger models.
- **Strong points worth keeping:** exact full-space neighbours regardless of the 3-D picture, explicit honesty notes about projection loss, resumable/staleness-aware embedding pipeline, and deterministic (seeded) PCA.
