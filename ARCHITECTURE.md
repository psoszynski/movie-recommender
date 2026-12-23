# Architecture

## 1. Big picture

```
                 ┌──────────────────────────────────────────────────────────────┐
                 │                 MovieRecommender (.NET 11 CLI)              │
                 │                                                              │
   internet      │  ┌─────────────┐                              ┌────────────┐ │
  ┌─────────┐    │  │  import     │                              │   embed    │ │
  │  TMDB   │◀───│──│ TMDB pages  │─────────────────────────────▶│ text → vec │ │
  │  API    │    │  │ → rows +    │                              └─────┬──────┘ │
  └─────────┘    │  │  overviews  │                                    │ HTTP   │
                 │  └─────────────┘                                    ▼        │
                 │                                          ┌───────────────┐   │
                 │  ┌───────────────────────────┐           │    Ollama     │   │
                 │  │      search / similar     │◀──────────│qwen3-embedding│   │
                 │  │   (RecommendationService) │           │:8b  (1998-d)  │   │
                 │  └─────────────┬─────────────┘           └───────────────┘   │
                 └────────────────┼─────────────────────────────────────────────┘
                                  │ EF Core 11  (LINQ → T-SQL)
                                  ▼
                 ┌──────────────────────────────────────────────────────────────┐
                 │  SQL Server 2025  (Docker, container vector-demo-sql)       │
                 │                                                              │
                 │   Movies (one table)        Movies.Embedding vector(1998)   │
                 │                              ORDER BY VECTOR_DISTANCE()     │
                 └──────────────────────────────────────────────────────────────┘
```

```mermaid
flowchart LR
    subgraph Internet
        TMDB[(TMDB API<br/>/discover)]
    end

    subgraph CLI["MovieRecommender CLI (.NET 11)"]
        IMP[TmdbImporter]
        EMB[EmbedService]
        REC[RecommendationService]
    end

    OLL[Ollama<br/>qwen3-embedding:8b]

    subgraph SQL["SQL Server 2025 (Docker)"]
        M[(Movies<br/>Embedding vector 1998)]
    end

    TMDB -->|paged discover| IMP
    IMP -->|bulk insert<br/>rows + overviews| M
    EMB -->|POST /api/embed| OLL
    EMB -->|UPDATE Embedding| M
    REC -->|embed query| OLL
    REC -->|VECTOR_DISTANCE + WHERE| M
```

## 2. Data pipeline — each step is idempotent

`import` pages TMDB's `/discover` API and inserts rows **with their plot overviews already
attached** (overviews arrive with the discover results). Titles without an overview are skipped —
they can't be embedded. `embed` then fills in the vectors. Two "NULL means not done yet" markers
make every step safe to re-run:

```
  Movies row lifecycle

   import                                  embed
  ────────▶ row + Overview ────────▶ Embedding = vector
            (no overview → skipped)
```

```mermaid
stateDiagram-v2
    [*] --> Imported : import (row + overview)
    Imported --> Embedded : embed
    Embedded --> Imported : embed --force (clears vectors)
```

`sync` runs the steps in order. Because each step skips titles already in the database /
`Embedding IS NULL`, re-running costs almost nothing once complete.

## 3. What gets embedded

```
"Toy Story (1995). Genres: Adventure,Animation,Children,Comedy,Fantasy.
 Toy Story is a 1995 American animated adventure comedy film ..."
```

- No prefixes — qwen3-embedding:8b needs none for our use; plain composed text is embedded as-is (nomic-embed-text, the previous model, required `search_document:` / `search_query:` prefixes).
- Title/year/genres — structured metadata the model can exploit ("90s animated").
- Overview — the main semantic content; it arrives with the TMDB import.

The exact text is stored in `Movies.EmbeddingText` so you can always see what the model saw.

## 4. Query paths

```mermaid
sequenceDiagram
    participant U as User (CLI)
    participant R as RecommendationService
    participant O as Ollama
    participant S as SQL Server

    U->>R: search "lonely robot finds love" --after 2000
    R->>O: embed "lonely robot finds love" (dimensions: 1998)
    O-->>R: float[1998]
    R->>S: SELECT TOP 10 ... WHERE Embedding IS NOT NULL AND Year >= 2000<br/>ORDER BY VECTOR_DISTANCE('cosine', Embedding, @q)
    S-->>R: ranked rows
    R-->>U: table of hits
```

| Command | Query vector comes from | Model call? |
|---|---|---|
| `search <text>` | Ollama embeds the text | yes |
| `similar <title>` | the anchor movie's stored vector | no |

### The one query that matters

```csharp
db.Movies
  .Where(m => m.Embedding != null)
  .Where(m => m.Year >= 2000)                       // ordinary relational filter
  .Select(m => new Hit(..., EF.Functions.VectorDistance("cosine", m.Embedding!.Value, vec)))
  .OrderBy(h => h.Distance)
  .Take(10)
```

```sql
SELECT TOP(@top) [m].[MovieId], [m].[Title], ...,
       VECTOR_DISTANCE('cosine', [m].[Embedding], @vec) AS [Distance]
FROM [Movies] AS [m]
WHERE [m].[Embedding] IS NOT NULL AND [m].[Year] >= 2000
ORDER BY VECTOR_DISTANCE('cosine', [m].[Embedding], @vec)
```

This is an **exact** (brute-force) scan: SQL Server computes the distance for every candidate
row. For ~20k × 1998 floats (~156 MB) it takes a few tens of milliseconds. At millions of rows you would
add a DiskANN vector index for approximate nearest-neighbour search. Status (Oct 2026): GA in
Azure SQL Database / Fabric / MI always-up-to-date, **preview in SQL Server 2025** (our Docker
container). To experiment locally:

```sql
ALTER DATABASE SCOPED CONFIGURATION SET PREVIEW_FEATURES = ON;   -- required in SQL Server 2025
CREATE VECTOR INDEX IX_Movies_Embedding ON Movies(Embedding)
    WITH (METRIC = 'cosine', TYPE = 'DiskANN');
-- queries then use VECTOR_SEARCH(...) instead of ORDER BY VECTOR_DISTANCE(...)
```

Caveats: the indexed table becomes read-only, EF Core does not translate `VECTOR_SEARCH` yet
(use `FromSqlRaw`), and Microsoft has announced the current on-disk format will need migration
in a future release. Do this only after `embed` is complete.

## 5. Genre-discovery experiment (off-pipeline, read-only on the database)

Research question: **how much of the observed genre clustering comes from explicitly embedding
genre names?** Two embedding sets are compared:

| | Experiment A (baseline) | Experiment B (content-only) |
|---|---|---|
| Input | title + year + genres + overview (`EmbedService.BuildDocumentText`) | `Title + ". " + Overview` verbatim — nothing else |
| Where | SQL Server `Movies.Embedding` (`vector(1998)`) | local binary cache, **never** SQL Server |

Data-protection rules baked into `GenreDiscoveryService`: no migrations, no table changes, no
writes to the database, no Ollama configuration changes; genre labels are used only for
*evaluation*, never as model input (naturally occurring genre words inside plot summaries are
kept — stripping them would edit the data, not test the model).

Cache layout (`experiments/genre-discovery/{pilot,full}/`, gitignored via `experiments/`):

```
manifest.json   metadata: model, dims, input spec, sample, norms, timings
entries.jsonl   append-only ledger: one {"id","text","norm"} per line — also the resume truth
vectors.f32     little-endian float32[n × 1998]; row k = ledger line k
```

Resume/self-healing: the ledger's line count decides what is already cached; the blob row is
appended *before* its ledger line, so a crash can only leave the blob longer — resume truncates
it back to the ledger. Pilot = 200 titles, stratified by first genre (seed 42, largest-remainder
allocation), run with `dotnet run -- experiment-embed --pilot`; the full pass (every title with
an overview) runs only after the pilot findings are reviewed. The ledger is append-only across
runs, so its row order no longer matches database order — consumers align cache rows to the
current population **by id**, not by position.

### Benchmark (`experiment-eval`)

`dotnet run -- experiment-eval` compares three datasets quantitatively and writes
`docs/data/genre-discovery.json`: Experiment A on the full corpus, Experiment A restricted to
the exact movie ids of B (apples-to-apples), and Experiment B. Per dataset:

* **genre purity@k** (k = 1, 5, 10, 20) — fraction of a movie's k nearest neighbours (cosine,
  1998-d, self excluded) whose *first* genre matches; the same rule as the 3-D colouring.
* **multi-label agreement** — any-shared-genre rate and mean genre-set Jaccard.
* **PCA-3-D** — purity over euclidean neighbours of the projected points, plus
  **neighbour preservation**@10/20 = |top-k(1998-d) ∩ top-k(PCA)| / k.
* per-PC **explained variance** + cumulative, **per-genre purity**@10, a first-genre
  **confusion matrix** over top-10 edges, and an exact **random baseline** from the corpus's
  actual genre distribution.
* **95% bootstrap CIs** (1000 resamples over per-movie values, seed 7).

Neighbours are computed row-by-row with bounded heaps — the n×n distance matrix is never
materialised. PCA reuses the shared `Services/Pca.cs` implementation that the visualisation
export also uses, so benchmark and 3-D view reduce the space identically. Genre labels are
used only here; they never influenced how Experiment B's vectors were generated.

### Dual-dataset visualisation (implemented)

The 3-D page has an **"Embedding input"** radio selector at the top of the sidebar:

1. **Full metadata** — title + year + genres + overview (Experiment A)
2. **Content only** — title + overview (Experiment B)

Both datasets use the same qwen3-embedding:8b model; the comparison is embedding *input* only —
no model switching. Per dataset, `VizExportService` precomputes PCA coordinates, explained
variance, exact neighbours, sample-query rankings + similarities and query-marker positions;
switching updates all of them instantly while preserving camera orientation, zoom and the pinned
movie (its neighbour lines re-point into the new dataset). Genre assignments and colours are
identical across datasets (same MovieIds), and the colour-mode control stays independent of the
selector. The export keeps one shared movie-metadata block plus separate per-dataset blocks,
exposes **no raw embedding vectors**, and adds no backend — the site stays static. A visible
indicator shows the active embedding input and the retained PCA variance.
Note: every title in the corpus has an overview, so Experiment B covers the same 19,617 titles
as Experiment A — the benchmark's matched population is the whole corpus, and the two 3-D views
plot identical point sets.

### Website tests and deployment

`tools/cdp-verify.mjs` drives the page over CDP (Chrome, `?debug=1`) and asserts 108 checks:
hero cloud frames, provenance diagram, chart series, dataset switches, five colour modes,
playground/matrix/vector-bar demos, the three guided experiments (state, captions, resets),
probed hover tooltips, trust-pin resolution, responsive layouts, reduced-motion behaviour and
console-error freedom. Ground truth (counts, trust pin, hover candidates) is derived from the
exported JSON or probed from the live page — never hand-typed. The site deploys to **Azure
Static Web Apps** — **https://salmon-bush-013709d03.3.azurestaticapps.net/** — via
`.github/workflows/azure-static-web-apps-salmon-bush-*.yml` (deploy target `app` = `docs`) on
every push to `main`; the workflow also accepts `workflow_dispatch` so any branch can be
deployed on demand.

## 6. Code map

```
Program.cs                         composition root (DI, logging) + command dispatcher
Models/Entities.cs                 Movie, EmbeddingConfig
Data/MovieDbContext.cs             EF model config (vector column, indexes), design-time factory, AppSettings
Services/TmdbImporter.cs           paged /discover import (month/year slicing under the 500-page cap), batched inserts
Services/EmbedService.cs           document text composition, batched Ollama embedding
Services/RecommendationService.cs  search / similar LINQ queries
Services/Pca.cs                       shared PCA (power iteration, seeded) — used by both the
                                      viz export and the benchmark, so reductions are identical
Services/VizExportService.cs       PCA (1998→3) + exact neighbours + sample queries → docs/data/movies.json
Services/GenreDiscoveryService.cs  experiment B: content-only embeddings → gitignored binary cache (section 5)
Services/GenreDiscoveryBenchmark.cs  A/B metrics → docs/data/genre-discovery.json (section 5)
Migrations/                        EF Core migrations (schema as code)
docker-compose.yml                 SQL Server 2025, shared volume with ../vector-search-ef
docs/                              interactive website (three.js + Canvas/SVG, no build step)
tools/cdp-verify.mjs               CDP test harness for the website (108 assertions)
```

```mermaid
classDiagram
    class Movie {
        int MovieId
        string Title
        int? Year
        string Genres
        int? TmdbId
        string MediaType
        string? Overview
        double? AvgRating
        int VoteCount
        string? EmbeddingText
        string? EmbeddingModel
        SqlVector~float~? Embedding
    }
```

## 7. Gotchas discovered while building this

1. **Nullable `SqlVector<float>?` on entities (EF Core 11.0.0).** Loading a `Movie` entity
   returns `Embedding == null` even when the column has data; reading the same column through
   a `.Select(...)` projection works. The code therefore reads vectors only via projections and
   uses `EmbeddingText` as the "has a vector" marker. (Writing vectors through entities works.)
2. **EF can't translate `OrderBy` over a record constructor.** `.Select(m => new Hit(...)).OrderBy(h => h.Distance)`
   fails; project to an anonymous type first, order, then map to the record.
3. **TMDB `/discover` caps at 500 pages per query.** A wide scope (e.g. all movies from 2010
   with ≥100 votes) silently truncates if paged naively. The importer slices by release month
   (movies) / first-air year (series) so every slice stays under the cap; results are deduped by
   `(media type, TMDB id)` across slices.
4. **Append-only caches drift from the database.** The experiment ledger gains rows across runs
   (old-corpus entries are never rewritten), so its position order ≠ database order. Anything
   joining cache to corpus must align by id — the benchmark and the viz export both do.
5. **Asymmetric embedding prefixes.** nomic-embed-text (the original model) wanted `search_document:` /
   `search_query:`; forgetting them silently degrades ranking. The current model (qwen3-embedding:8b)
   needs none — prefixes live in `EmbeddingConfig` and are empty for it.

## 8. Where this differs from pgvector

| | SQL Server 2025 | pgvector |
|---|---|---|
| Type | `vector(n)` float32, ≤ 1998 dims | `vector`, `halfvec`, `sparsevec`, `bit` |
| Distances | cosine, euclidean, dot | + L1, Hamming, Jaccard |
| ANN index | DiskANN (preview) | HNSW, IVFFlat (mature) |
| EF Core | built-in via `SqlVector<float>` | `Npgsql` + `pgvector` package |

For datasets of this size both are exact-scan and equivalent; the choice is about which
database you already run.
