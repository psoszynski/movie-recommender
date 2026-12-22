# MovieRecommender — semantic movie search with EF Core 11, SQL Server 2025 vectors and Ollama

A learning project that turns the public **MovieLens** dataset into a semantic search +
recommendation engine, entirely on your Mac:

- **.NET 11 / EF Core 11** code-first model with a native `vector(1998)` column
- **SQL Server 2025** (Docker) — `VECTOR_DISTANCE` combined with ordinary `WHERE` filters
- **Ollama + qwen3-embedding:8b** — free, local embeddings via `Microsoft.Extensions.AI`
- Plot overviews from **TMDB** (optional API key) or **Wikipedia** (no key)

See [ARCHITECTURE.md](ARCHITECTURE.md) for diagrams and the "why" behind each piece, or open the
**[interactive website](https://salmon-bush-013709d03.3.azurestaticapps.net/)** — a guided
explainer built from this project's real embeddings: you can fly through the 16,287-title vector
universe, replay the four guided experiments (including the mystery of Action's two islands), and
run the distance metrics yourself. See [§7](#7-interactive-website-docs) for deployment details.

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

## 3. (Optional) TMDB API key — better plot summaries

1. Create a free account at https://www.themoviedb.org, then *Settings → API → Request an API key*.
2. `export TMDB_API_KEY=your_key_here`

Without a key the `enrich` step falls back to Wikipedia page summaries (~60 % hit rate,
occasional wrong article, and Wikipedia rate-limits aggressively — expect the full pass to take
an hour or more with retries). Both work; **TMDB is strongly recommended** for the full dataset.
The pipeline is resumable, so you can also just let `enrich` run in chunks whenever convenient.

## 4. Build the database

```sh
dotnet run -- sync
```

`sync` is idempotent and resumable — Ctrl‑C anytime, run again, it continues. It performs:

| Step | Command | What happens | Time (M‑series Mac) |
|---|---|---|---|
| 1 | `migrate` | EF migrations create `MovieRec` with `Movies`, `Ratings`, `Tags` | 2 s |
| 2 | `import` | Downloads `ml-latest-small.zip` (1 MB), loads 9.7k movies, 100k ratings, 3.7k tags, computes rating aggregates | 10 s |
| 3 | `enrich` | Fetches plot overviews (4 parallel HTTP requests) | TMDB: ~5 min · Wikipedia: 1 h+ |
| 4 | `embed` | Embeds `title + year + genres + tags + overview` with Ollama in batches of 32 | ~50 min (qwen3-embedding:8b is ~8× slower per doc than nomic-embed-text) |

`embed` is also *self-healing*: if an overview arrives after a movie was already embedded, the
stored `EmbeddingText` no longer matches and the movie is re-embedded on the next run.

Check progress at any time with `dotnet run -- stats`.

### Adding newer movies and series from TMDB (optional, needs `TMDB_API_KEY`)

MovieLens `ml-latest-small` stops in 2018‑2019. To add newer titles:

```sh
dotnet run -- import-tmdb          # popular movies from 2023 + popular series of any year
dotnet run -- embed
dotnet run -- search "a detective drama set in a small town" --type tv
```

Flags: `--from-year 2023`, `--min-votes 100` (movies), `--tv-min-votes 100`, `--max-pages 500`
(per slice), `--movies-only` / `--tv-only`. Queries accept `--type movie|tv`.

TMDB rows have `Source = "tmdb"` and **no per-user ratings**: `AvgRating` is TMDB's
`vote_average / 2` (0–5) and `RatingCount` is `vote_count`. They appear in `search`, `similar` and `for-user` results (but never shape a user's taste vector), and `export-viz` still exports MovieLens titles only.
Overviews come with the TMDB results, so `enrich` is not needed for them. The command is
idempotent: titles already in the database are skipped.

## 5. Query

All query commands accept the same filters:
`--genre X  --min-rating 3.5  --min-ratings 20  --after 1990  --before 2010  --top 10`

```sh
# Free-text semantic search
dotnet run -- search "a lonely robot finds love" --after 2000
dotnet run -- search "heist crew plans one last job" --min-ratings 50

# Movies similar to a given title (uses the stored vector, no model call)
dotnet run -- similar "The Matrix" --genre Sci-Fi
dotnet run -- similar "Toy Story" --after 2005

# Content-based recommendations for a MovieLens user (1–610)
dotnet run -- for-user 42 --min-ratings 30
```

Output columns: cosine **dist**ance (lower = closer), average **rating**, number of **votes**, title.

## 6. Day-to-day commands

```sh
dotnet run -- stats                  # pipeline progress
dotnet run -- embed --force          # recompute all vectors (after changing the embedding text/model)
dotnet run -- enrich --limit 100     # try 100 more movies only
dotnet run -- reset                  # drop & recreate the database
dotnet run -- export-viz             # regenerate docs/data/movies.json (PCA snapshot for the explainer page)
dotnet run -- experiment-embed --pilot   # genre-discovery experiment: 200-movie content-only pilot
                                        # (cached under experiments/, read-only on the database)
dotnet run -- experiment-embed           # full pass: every movie with a non-empty overview
dotnet run -- experiment-eval            # A/B benchmark → docs/data/genre-discovery.json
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

The page is organised as eight numbered questions (01–08), from *"what does a machine see when it
reads a title?"* to the lessons worth keeping:

1. **Real-vector inspector** — a featured title's exact stored document text next to all 1,998
   genuine embedding components.
2. **Cosine playground + cosine matrix** — draggable 2-D vectors with live similarity, dot
   product, Euclidean and magnitude readouts, plus the measured 4×4 cosine-distance matrix
   between four featured titles.
3. **The vector universe** (§04) — all 16,287 titles in the Three.js scene: dataset and colour
   switches, filters, queries, pins, and a **guided-experiment strip** of four one-click
   walkthroughs (genre discovery without being told · the two islands of Action · how much the
   3-D picture can be trusted · does metadata change a recommendation?). Each experiment ends
   in a measured answer; Reset restores documented defaults; reduced-motion is respected.
4. **Results** — the genre-discovery benchmark rendered from `docs/data/genre-discovery.json`
   on the matched 15,992-title population: full metadata vs content-only embeddings, exact
   1998-d search vs the same search in the 3-D projection, with the random baseline preserved.
5. **Mystery section** — the Action two-island investigation with its reproducible observation.
6. **RAG pipeline** — a compact six-stage diagram, labelled as simplified/illustrative.

Every number on the page is sourced from `docs/data/*.json` — nothing is hard-coded or invented.
The site ships an optional uniform-point-size control and a debug hook (`?debug=1` +
`window.__viz`) used by the CDP test harness (`tools/cdp-verify.mjs`).

Regenerate the data files after re-embedding (needs Ollama for the sample queries):

```sh
dotnet run -- export-viz                  # writes docs/data/movies.json (PCA snapshot, every embedded title)
dotnet run -- export-viz --min-ratings 50 # shrink the file to well-rated titles
dotnet run -- experiment-eval             # refreshes docs/data/genre-discovery.json
python3 -m http.server 8765 -d docs       # preview at http://localhost:8765/
```

## Key findings (measured, not marketing)

- Genre structure is real but weak from plot text alone: exact 1998-d neighbour purity@10 is
  51.9 % (full metadata) / 39.0 % (content-only) — the metadata adds ≈13 pp.
- The 3-D picture is honest about shape but unsafe to search: only ≈1.6 % of each title's exact
  top-10 survives the projection; purity drops 51.9 % → 40.7 % (full) / 39.0 % → 29.0 % (content).
- The famous "two islands of Action movies" is a writing-style artefact: the small lobe is
  encyclopaedic Wikipedia-style overviews (92.3 % of it matches that template vs 0.0 % of the
  large lobe), and the split scores ≈0.46 silhouette in 3-D vs ≈0.03 in 1,998-d.
- At ~16k rows an exact full-dimensional scan costs milliseconds — no ANN index needed.

Full detail in [ARCHITECTURE.md](ARCHITECTURE.md), [REPORT.md](REPORT.md) and
`research/cluster-analysis/`.

## Configuration (environment variables)

| Variable | Default | Purpose |
|---|---|---|
| `MOVIEREC_CONNECTION` | docker-compose values | SQL Server connection string |
| `OLLAMA_URL` | `http://localhost:11434` | Ollama endpoint |
| `TMDB_API_KEY` | *(unset)* | Enables TMDB overviews |
| `MOVIEREC_DATA_DIR` | `bin/.../data` | Where the MovieLens zip is cached |
| `MOVIEREC_EXPERIMENTS_DIR` | `./experiments/genre-discovery` | Cache for the genre-discovery experiment vectors (gitignored) |

## Experiments to try

- **Genre discovery** (in progress): can qwen3-embedding cluster movies by genre from plot text alone,
  with genres/tags/year withheld? See `Services/GenreDiscoveryService.cs` and the pilot cache under
  `experiments/genre-discovery/` — `experiment-embed --pilot` first, full run after reviewing findings.
- Set `Microsoft.EntityFrameworkCore` logging to `Information` in `Program.cs` and read the generated `VECTOR_DISTANCE` SQL.
- Add a query instruct to `EmbeddingConfig.QueryPrefix` (qwen3-embedding supports instruction-tuned queries) and compare result quality.
- Change `BuildDocumentText` (e.g. drop genres, or add top-rated user tags only) and `embed --force`.
- Swap `qwen3-embedding:8b` for `:4b` (2560 dims) or `:0.6b` (1024 dims): update `EmbeddingConfig`, add a migration, `embed --force`.
- Try the full 4096-d vectors with a `vector(4096, float16)` column (preview feature — needs `PREVIEW_FEATURES = ON`) and compare search quality against the 1998-d truncation.
- Compare `euclidean` vs `cosine` in `RecommendationService.RankAsync`.
- Try the `for-user` centroid with different weighting (`Stars - 2.5`, or only 5★ movies).
- Add hybrid search: SQL Server full-text index on `Overview` + reciprocal-rank fusion with the vector ranking.

## Data licence

MovieLens data © GroupLens Research, University of Minnesota — free for research and
education, see https://grouplens.org/datasets/movielens/. Plot summaries © TMDB or
Wikipedia contributors (CC BY-SA).
