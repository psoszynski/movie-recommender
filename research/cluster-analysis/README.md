# Cluster analysis — "do some genres form two clusters?"

Read-only investigation of the content-only ("Experiment B") embedding space,
performed while building the visualisation's "Colour by" feature. Nothing in the
application, the database or the embeddings was modified by this research; the
only repo files it produced are `docs/data/writing-style.json` (the export below)
and this folder.

## What the investigation concluded (short version)

The two-lobed appearance of most genres in the 3-D view is a property of the
PCA projection plus a real but **diffuse** axis in the 1998-dimensional space:
the *writing style* of the overview (encyclopaedic Wikipedia-style introductions
vs teaser/plot-style blurbs), confounded with data source, overview length,
decade, media type and popularity. Full-space silhouette at k=2 is ≈0.02–0.03
(a continuum), versus ≈0.40–0.54 in 3-D. See `research-report.md` for the full
numbers, tables and method.

## Files

| file | what it is |
|---|---|
| `analyzer-Program.cs` | the research implementation (BCL-only C# console program): integrity checks, k-medoids sweeps, silhouettes + random-label nulls, cross-space ARI transfer, within-genre NN coherence, attribute cross-tabs. Stages: `load`, `sweep`, `deep`. |
| `research-report.md` | the findings: tables, per-genre sweeps, the Action lobe analysis, confounding discussion. |
| `findings-sweep.json` | machine-readable output of the `sweep` stage (per-genre k=2–6 silhouettes, nulls, sep-ratios, ARI). |
| `findings-deep.json` | machine-readable output of the `deep` stage (lobe composition, style cross-tabs, length/decade/type/popularity correlations). |
| `partitions.json` | the k-medoids label partitions per genre per space (3-D and full 1998-d). |
| `writing_style_export.py` | generates `docs/data/writing-style.json` (per-movie writing style + true overview length, keyed by movie id) with the **exact** regex families used by the research; validates against the research anchors and exits non-zero on any discrepancy. |

The classification regexes are identical between `analyzer-Program.cs`
("linguistic templates") and `writing_style_export.py`:
`isA_year_film` (encyclopaedic) tested first, then `teaser_opening` (teaser),
else other; missing = no overview in the database. The two implementations are
independent (C# vs Python); during the investigation a third, transient Python
recompute of the key clustering numbers agreed digit-for-digit with the C#
analyzer — that recompute was run inline and is not preserved as a file, but
its conclusions are reproducible from the artifacts above.

## Reproducing the research

Prerequisites: the repo with the Experiment-B vector cache at
`experiments/genre-discovery/full/` (`entries.jsonl` + `vectors.f32`),
`docs/data/movies.json`, a running SQL Server with the `Movies` table
(research uses **read-only** `sqlcmd` SELECTs), .NET SDK, Python 3.

1. **Metadata dump** (full overviews; 10 pipe-separated fields per row, field 9
   the sanitized overview — CR/LF/TAB/`|` neutralised so rows never break):

   ```sh
   sqlcmd -S localhost,1433 -U sa -P '<password>' -C -d MovieRec -h -1 -W -y 0 -s '|' -Q \
     "SET NOCOUNT ON; SELECT MovieId, Title, Year, Genres, MediaType, Source, AvgRating, RatingCount, TmdbId, REPLACE(REPLACE(REPLACE(REPLACE(ISNULL(Overview,''), CHAR(13),' '), CHAR(10),' '), CHAR(9),' '), '|','/') FROM Movies" \
     > meta.tsv
   ```

   The analyzer reads `meta.tsv` from `../` relative to its project directory;
   only fields 0 and 9 are used (the rest are cross-checked against
   `movies.json`). `writing_style_export.py` accepts its own 3-field dump
   (`MovieId|LEN|overview`) via `--meta`, or queries the database itself.

2. **Analyzer**: create a console project, drop in `analyzer-Program.cs` as
   `Program.cs`, place `meta.tsv` one level up, then run the stages from the
   project directory (adjust the hard-coded `Repo` path if the repo lives
   elsewhere):

   ```sh
   dotnet new console -n analyzer && cp analyzer-Program.cs analyzer/Program.cs
   cd analyzer && dotnet run -- load    # integrity: cache↔dataset membership, norms, PCA EV
   dotnet run -- sweep                  # writes findings-sweep.json
   dotnet run -- deep                   # writes findings-deep.json, partitions.json
   ```

3. **Writing-style export** (the file the visualisation consumes):

   ```sh
   python3 writing_style_export.py            # queries the DB read-only
   # or, offline:  python3 writing_style_export.py --meta <3-field dump>
   ```

   It writes `docs/data/writing-style.json` and validates the research anchors:
   2,476 Action titles in the content-only dataset, 619 of them encyclopaedic,
   per-source Action style mix (MovieLens 0.346/0.265, TMDB 0.003/0.382).
   Any discrepancy exits non-zero — the counts are computed, never hard-coded.

## Where the classification is used on the site

`docs/app.js` fetches `docs/data/writing-style.json` and offers it as the
"Overview writing style" and "Overview length" entries of the "Colour by"
dropdown; the collapsible "Why do some genres form two apparent clusters?" in
the universe sidebar summarises the findings. Raw corpus embeddings are never
exposed by the export (style + length only), embeddings were not regenerated,
and no PCA coordinates changed.