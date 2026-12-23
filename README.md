# MovieRecommender — semantic movie search with EF Core 11, SQL Server 2025 vectors and Ollama

A learning project that turns popular **TMDB** titles into a semantic search +
recommendation engine, entirely on your Mac:

- **.NET 11 / EF Core 11** code-first model with a native `vector(1998)` column
- **SQL Server 2025** (Docker) — `VECTOR_DISTANCE` combined with ordinary `WHERE` filters
- **Ollama + qwen3-embedding:8b** — free, local embeddings via `Microsoft.Extensions.AI`
- Plot overviews arrive with the **TMDB** import (API key required)

See [ARCHITECTURE.md](ARCHITECTURE.md) for diagrams and the "why" behind each piece, or open the
**[interactive website](https://salmon-bush-013709d03.3.azurestaticapps.net/)** — a guided
explainer built from this project's real embeddings: you can fly through the 19,617-title vector
universe, replay the three guided experiments, and run the distance metrics yourself. See
[§7](#7-interactive-website-docs) for deployment details.

---

## 0. Prerequisites

| Tool | Check | Install |
|---|---|---|
| .NET 11 SDK | `dotnet --version` → 11.x | https://dot.net |
| Docker Desktop | `docker --version` | https://docker.com |
| Ollama | `ollama --version` | `brew install ollama` |
| dotnet-ef (optional, for new migrations) | `dotnet ef --version` | `dotnet tool install -g dotnet-ef` |

## 1. Start SQL Server 2025

The project shares one container with `../vector-search-ef`. Start it from either folder:

```sh
docker compose up -d
docker compose ps          # wait for "healthy" (~30 s on first start)
```

| Setting | Value |
|---|---|
| Server | `localhost,1433` |
| Login / password | `sa` / `YourStrong!Passw0rd` |
| Database | `MovieRec` (created by migrations) |
| Edition | Developer (free, not for production) |

> **Apple Silicon**: the image is x64-only. Enable *Docker Desktop → Settings → General →
> "Use Rosetta for x86_64/amd64 emulation"*. `platform: linux/amd64` is pinned in compose.

Handy: `docker compose stop` / `start` keep data; `docker compose down -v` wipes everything.

## 2. Start Ollama and pull the embedding model

```sh
ollama serve &                       # or start the Ollama menu-bar app
ollama pull qwen3-embedding:8b       # ~4.7 GB, native 4096-d embeddings (MRL-truncated to 1998-d)
```

Verify (ask for the truncated 1998-d prefix that fits the `vector(1998)` column):

```sh
curl -s localhost:11434/api/embed -d '{"model":"qwen3-embedding:8b","input":"hello","dimensions":1998}' | head -c 200
```

## 3. TMDB API key — required

1. Create a free account at https://www.themoviedb.org, then *Settings → API → Request an API key*.
2. `export TMDB_API_KEY=your_key_here`

The corpus and its plot overviews both come from TMDB, so `import` needs the key. Titles without
an overview are skipped at import (they can't be embedded), and the import is resumable.

## 4. Build the database

```sh
dotnet run -- sync
```

`sync` is idempotent and resumable — Ctrl‑C anytime, run again, it continues. It performs:

| Step | Command | What happens | Time (M‑series Mac) |
|---|---|---|---|
| 1 | `migrate` | EF migrations create `MovieRec` with the `Movies` table | 2 s |
| 2 | `import` | Pages TMDB `/discover` for popular movies (from `--from-year`, ≥ `--min-votes` votes) and series (any year, ≥ `--tv-min-votes` votes); overviews arrive with the results | ~2 min for 19.6k |
| 3 | `embed` | Embeds `title + year + genres + overview` with Ollama in batches of 32 | ~7 titles/s |

`embed` is also *self-healing*: if a title's composed text changes after it was embedded, the
stored `EmbeddingText` no longer matches and it is re-embedded on the next run.

Check progress at any time with `dotnet run -- stats`.

### Growing the corpus

`import` is idempotent (titles already stored are skipped), so re-running it with wider flags
adds to the corpus without touching existing rows:

```sh
dotnet run -- import --from-year 2010 --min-votes 100 --tv-min-votes 50
dotnet run -- embed
```

Flags: `--from-year`, `--min-votes` (movies), `--tv-min-votes`, `--max-pages` (per slice),
`--movies-only` / `--tv-only`. TMDB's `/discover` caps at 500 pages per query, so the importer
slices by release month (movies) / first-air year (series) to stay under it. `AvgRating` is
TMDB's `vote_average / 2` (0–5) and `VoteCount` is `vote_count`.

## 5. Query

All query commands accept the same filters:
`--genre X  --min-rating 3.5  --min-votes 20  --after 1990  --before 2010  --type movie|tv  --top 10`

```sh
# Free-text semantic search
dotnet run -- search "a lonely robot finds love" --after 2000
dotnet run -- search "heist crew plans one last job" --min-votes 50

# Movies similar to a given title (uses the stored vector, no model call)
dotnet run -- similar "The Matrix" --genre Sci-Fi
dotnet run -- similar "Toy Story" --after 2005
```

Output columns: cosine **dist**ance (lower = closer), average **rating**, number of **votes**, title.

## 6. Day-to-day commands

```sh
dotnet run -- stats                  # pipeline progress
dotnet run -- embed --force          # recompute all vectors (after changing the embedding text/model)
dotnet run -- reset                  # drop & recreate the database
dotnet run -- export-viz             # regenerate docs/data/movies.json (PCA snapshot for the explainer page)
dotnet run -- experiment-embed --pilot   # genre-discovery experiment: 200-title content-only pilot
                                        # (cached under experiments/, read-only on the database)
dotnet run -- experiment-embed           # full pass: every title with an overview
dotnet run -- experiment-eval            # A/B benchmark → docs/data/genre-discovery.json
dotnet run -- selftest                 # pure-math regression checks for the benchmark core
```

### Changing the schema

```sh
# edit Models/Entities.cs or Data/MovieDbContext.cs, then:
dotnet ef migrations add <DescriptiveName>
dotnet run -- migrate
```

### Looking at the data directly

```sh
docker exec -it vector-demo-sql /opt/mssql-tools18/bin/sqlcmd \
  -S localhost -U sa -P 'YourStrong!Passw0rd' -C -d MovieRec \
  -Q "SELECT TOP 3 Title, LEFT(EmbeddingText,120) FROM Movies WHERE Embedding IS NOT NULL"
```

Try raw T-SQL vector search:

```sql
DECLARE @q vector(1998) = (SELECT TOP 1 Embedding FROM Movies WHERE Title = 'The Matrix');
SELECT TOP 5 Title, VECTOR_DISTANCE('cosine', Embedding, @q) AS dist
FROM Movies WHERE Embedding IS NOT NULL ORDER BY dist;
```

## 7. Interactive website (`docs/`)

A question-driven, self-contained explainer built entirely from this project's real exported
embeddings — **no framework, no build step, no backend**. Live:
**https://salmon-bush-013709d03.3.azurestaticapps.net/** — deployed to **Azure Static Web
Apps** on every push to `main` by
`.github/workflows/azure-static-web-apps-salmon-bush-*.yml` (`app_location: docs`,
`output_location: ""`).

The page is organised as seven numbered questions (01–07), from *"how do you find a movie you
cannot remember?"* to the lessons worth keeping:

1. **Question + provenance** — the corpus at a glance (19,617 titles), a one-open-source
   provenance diagram (TMDB → corpus → vectors) and a live TMDB source-record panel.
2. **Meaning** — the exact stored document text of a featured title next to all 1,998 genuine
   embedding components; provider-neutral injection and the MRL truncation explained.
3. **Search** — keyword vs semantic search, the schema, embedding config, exact vs approximate
   (ANN) vector search, plus a distance playground and a measured 4×4 cosine matrix between the
   four featured titles.
4. **The vector universe** (§04) — all 19,617 titles in the Three.js scene: embedding-input and
   colour-mode switches (genre · media type · release decade · popularity · none), filters,
   queries, pins, and a **guided-experiment strip** of three one-click walkthroughs (genre
   discovery without being told · how much the 3-D picture can be trusted · does metadata change
   a recommendation?). Each experiment ends in a measured answer; Reset restores documented
   defaults; reduced-motion is respected.
5. **Findings** — the genre-discovery benchmark rendered from `docs/data/genre-discovery.json`
   on the fully matched 19,617-title population: full metadata vs content-only embeddings, exact
   1998-d search vs the same search in the 3-D projection, with the random baseline preserved.
6. **Lessons** and 7. **Conclusion & further exploration**.

Every number on the page is sourced from `docs/data/*.json` — nothing is hard-coded or invented.
The site ships an optional uniform-point-size control and a debug hook (`?debug=1` +
`window.__viz`) used by the CDP test harness (`tools/cdp-verify.mjs`).

Regenerate the data files after re-embedding (needs Ollama for the sample queries):

```sh
dotnet run -- export-viz                  # writes docs/data/movies.json (PCA snapshot, every embedded title)
dotnet run -- export-viz --min-votes 50   # shrink the file to well-voted titles
dotnet run -- experiment-eval             # refreshes docs/data/genre-discovery.json
python3 -m http.server 8765 -d docs       # preview at http://localhost:8765/
```

## Key findings (measured, not marketing)

- Genre structure is real but weak from plot text alone: exact 1998-d neighbour purity@10 is
  47.2 % (full metadata) / 35.2 % (content-only) — the metadata adds ≈12 pp.
- The 3-D picture is honest about shape but unsafe to search: only ≈1.2 % of each title's exact
  top-10 survives the projection; purity drops 47.2 % → 38.3 % (full) / 35.2 % → 26.0 % (content).
- At ~20k rows an exact full-dimensional scan costs milliseconds — no ANN index needed.

Full detail in [ARCHITECTURE.md](ARCHITECTURE.md) and [REPORT.md](REPORT.md).

## Configuration (environment variables)

| Variable | Default | Purpose |
|---|---|---|
| `MOVIEREC_CONNECTION` | docker-compose values | SQL Server connection string |
| `OLLAMA_URL` | `http://localhost:11434` | Ollama endpoint |
| `TMDB_API_KEY` | *(unset)* | Required for `import` |
| `MOVIEREC_EXPERIMENTS_DIR` | `./experiments/genre-discovery` | Cache for the genre-discovery experiment vectors (gitignored) |

## Experiments to try

- **Genre discovery** (complete): can qwen3-embedding cluster movies by genre from plot text alone,
  with genre labels withheld? See `Services/GenreDiscoveryService.cs`, the cache under
  `experiments/genre-discovery/` and the benchmark in `Services/GenreDiscoveryBenchmark.cs`.
- Set `Microsoft.EntityFrameworkCore` logging to `Information` in `Program.cs` and read the generated `VECTOR_DISTANCE` SQL.
- Add a query instruct to `EmbeddingConfig.QueryPrefix` (qwen3-embedding supports instruction-tuned queries) and compare result quality.
- Change `BuildDocumentText` (e.g. drop genres, or add the year to the content-only experiment) and `embed --force`.
- Swap `qwen3-embedding:8b` for `:4b` (2560 dims) or `:0.6b` (1024 dims): update `EmbeddingConfig`, add a migration, `embed --force`.
- Try the full 4096-d vectors with a `vector(4096, float16)` column (preview feature — needs `PREVIEW_FEATURES = ON`) and compare search quality against the 1998-d truncation.
- Compare `euclidean` vs `cosine` in `RecommendationService.RankAsync`.
- Add hybrid search: SQL Server full-text index on `Overview` + reciprocal-rank fusion with the vector ranking.
- Widen the corpus (older movies, lower vote thresholds) and watch the benchmark numbers move.

## Data licence

Title data and plot summaries © TMDB — free for research and education under their terms,
see https://www.themoviedb.org/ (this project uses the public API and is not affiliated with TMDB).
