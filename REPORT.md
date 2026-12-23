# Movie Recommender — Report

**Date:** 2026-12-23 · **Corpus:** TMDB-only, 19,617 titles · **Status:** verified end to end

## 1. Project overview

A .NET 11 CLI that builds a semantic movie/TV search and recommendation engine on one open
source — TMDB — plus a static explainer website generated from the project's real embeddings:

- **Corpus:** 19,617 titles — popular movies released from 2010 with ≥100 votes (12,510) and
  series of any year with ≥50 votes (7,107). Every title carries a TMDB plot overview, so every
  title is embeddable.
- **Pipeline:** `migrate → import → embed → query`, each step idempotent.
- **Stack:** EF Core 11 + SQL Server 2025 native `vector(1998)` columns, Ollama embeddings
  (`qwen3-embedding:8b`), three.js explainer page in `docs/`.

The earlier MovieLens/Wikipedia corpus is preserved on the `archive/full-corpus` branch; this
report and the whole `main` branch describe the TMDB-only project.

## 2. Embedding configuration

| Item | Value | Source |
|---|---|---|
| Model | `qwen3-embedding:8b` | `Models/Entities.cs` (`EmbeddingConfig`) |
| Dimensions | 1998 (`vector(1998)` column) — MRL-truncated prefix of the model's native 4096-d | same |
| Inference provider | Ollama, local `http://localhost:11434`, via Microsoft.Extensions.AI behind `IEmbeddingGenerator<string, Embedding<float>>` — swappable to Azure OpenAI with a one-line DI change | `Program.cs` |
| Vector database | SQL Server 2025 (Docker); cosine search via `EF.Functions.VectorDistance("cosine", …)` — exact brute-force scan; DiskANN available in preview | `docker-compose.yml` |
| Document text | `Title (Year). Genres: A,B,C. Overview` — no prefixes (qwen3-embedding needs none) | `Services/EmbedService.cs` |
| Query text | raw user query, no prefix | same |

Staleness handling: the exact embedded text is stored in `Movies.EmbeddingText`; rows are
re-embedded only when it differs from the freshly composed text.

## 3. Measured results — genre discovery (`experiment-eval`)

Research question: how much genre structure can be recovered from plot text alone, with genre
labels withheld from the model? Two embedding inputs over the **same 19,617 titles**: full
metadata (title + year + genres + overview) vs content-only (`Title + ". " + Overview`).

| Metric (k = 10) | A-full | A-subset | B content-only |
|---|---|---|---|
| Genre purity (exact 1998-d cosine) | **47.2 %** | 47.2 % | **35.2 %** |
| Genre purity (PCA 3-D euclidean) | 38.3 % | 38.3 % | 26.0 % |
| ≥1 shared genre | **93.4 %** | 93.4 % | **81.1 %** |
| Neighbour preservation of the exact top-10 | 1.2 % | 1.2 % | 1.0 % |
| PCA explained variance (3 dims) | 8.7 % | 8.7 % | 6.3 % |
| Random baseline — first genre / any shared / Jaccard | 12.5 % / 47.3 % / 0.159 | — | — |

Readings:

- Genre labels add ≈12 pp of exact-space purity over plot text alone; even content-only
  embeddings sit far above the 12.5 % random first-genre baseline, so plot text carries real
  genre signal.
- The 3-D picture is honest about shape but unsafe to search: ≈1 % of each title's exact top-10
  survives the projection, and purity drops by ≈9 pp under PCA-3-D neighbours (both datasets).
- A live A/B on the website (experiment E3) shows the same shift on one query: of the top 8
  full-metadata hits, 3 also appear under content-only and 8 of the 8 slots changed occupant.

Full numbers, per-k curves, per-genre purity, confusion matrix and 95 % bootstrap CIs live in
`docs/data/genre-discovery.json` (regenerated on this corpus, 2026-12-23).

## 4. 3-D visualisation

- **PCA (1998 → 3)** by hand — power iteration with deflation, seeded (`Random(42)`), shared
  between the export and the benchmark so reductions are identical. 8.7 % variance retained
  (full metadata) / 6.3 % (content-only) — stated on the page, never hidden.
- Coordinates are computed **offline** at `export-viz` and shipped as a static snapshot
  (`docs/data/movies.json`, ≈7 MB); the browser only renders.
- Neighbour lines and query markers use the **exact 1998-d space**, never the projection.
- Five colour modes: genre (first genre), media type, release decade, popularity (votes), none.

## 5. Website and verification

Seven question-driven sections (Question · Meaning · Search · Universe · Findings · Lessons ·
Conclusion), three guided experiments, five colour modes, two embedding-input datasets — all
figures sourced from `docs/data/*.json`.

Verification performed on the final corpus (2026-12-23):

- `dotnet build` — clean; `dotnet run -- selftest` — 21/21 pure-math checks.
- CDP harness (`tools/cdp-verify.mjs`) — **108/108 checks**: provenance, charts, dataset and
  colour switches, playground, three experiments, probed hover tooltips, trust pin, responsive
  layouts, reduced motion, zero console errors.
- Screenshot review at 1920 / 1440 / 1366 / 390 px — no overflow, no layout breakage.
- Deployment: Azure Static Web Apps, branch-selectable via `workflow_dispatch`.

## 6. What changed in this revision

The project was simplified from a dual-source corpus (MovieLens + TMDB, enrich step, ratings/tags
schema, per-user recommendations) to the TMDB-only corpus above, then grown from 6,545 to 19,617
titles by widening the discover scope. The benchmark was fixed to align the append-only
experiment cache by id rather than ledger position. Everything measured above was re-run on the
new population; no figure from the old corpus is reused.