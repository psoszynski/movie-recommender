# Do Action (and other genres) really contain two clusters?

Read-only investigation of the content-only ("Experiment B") embedding space.
No application code, embeddings, database or website was modified.

## Data & method

- Vectors: `experiments/genre-discovery/full/` — 15,992 unit-norm Qwen3-embedding:8b
  vectors (1998-d), verified: norms 0.999999–1.000001, cache↔dataset membership
  exact (0 missing / 0 unexpected), full overviews recovered from the live DB via
  read-only sqlcmd dump (16,287 rows, 0 integrity mismatches, 0 cross-check diffs
  vs `docs/data/movies.json`).
- 3-D coordinates: `docs/data/movies.json` → `datasets.contentOnly.pca` (the exact
  coordinates the visualisation renders). **PC1–PC3 explain 3.02% + 2.25% + 1.93%
  = 7.20% of variance.**
- Clustering: k-medoids (exact on precomputed distance matrices), k=2–6, 10 seeded
  restarts, silhouette per k + random-label null; cross-space partition transfer
  (ARI); within-genre 10-NN graph coherence; attribute correlations. Two independent
  implementations (C# analyzer + Python recompute) agree digit-for-digit.
- Genres swept: all 9 with n ≥ 400 (Comedy 3746, Drama 3729, Action 2476,
  Animation 1330, Crime 901, Horror 739, Adventure 686, Documentary 552, Sci-Fi 486).

## Headline

The two-lobed appearance is real **in the 3-D projection** and reflects a real but
**diffuse axis in the 1998-d space**: the overview *writing style* of the corpus
(encyclopedic Wikipedia-style introductions vs teaser/plot-style blurbs), which is
itself confounded with data source, overview length, decade, media type and
popularity. It is **not** evidence of two dense semantic clusters of Action movies.

## 1. Is k=2 genuine? (3-D vs full space)

| genre | n | 3-D sil(k=2) | 3-D null | full sil(k=2) | full null | full sep-ratio | 3-D sep-ratio | ARI(3D,full) |
|---|---|---|---|---|---|---|---|---|
| Comedy | 3746 | +0.459 | +0.005 | +0.020 | −0.000 | 0.29 | 1.77 | +0.497 |
| Drama | 3729 | +0.453 | +0.005 | +0.027 | +0.000 | 0.34 | 2.10 | +0.669 |
| Action | 2476 | +0.459 | −0.001 | +0.027 | +0.000 | 0.33 | 1.90 | +0.489 |
| Animation | 1330 | +0.404 | +0.000 | +0.030 | +0.000 | 0.34 | 1.22 | +0.056 |
| Crime | 901 | +0.542 | −0.002 | +0.022 | +0.000 | 0.30 | 1.62 | +0.425 |
| Horror | 739 | +0.540 | +0.008 | +0.027 | −0.000 | 0.36 | 2.03 | +0.646 |
| Adventure | 686 | +0.499 | +0.004 | +0.028 | +0.000 | 0.37 | 1.86 | +0.558 |
| Documentary | 552 | +0.245 (k=4 best) | −0.030 | +0.016 | +0.000 | 0.25 | 1.90 | −0.004 |
| Sci-Fi | 486 | +0.281 (k=3 best) | −0.057 | +0.021 | −0.000 | 0.30 | 0.87 | +0.103 |

- 3-D: silhouette k=2 = 0.40–0.54, ~100× the null, k=2 best in 7/9 genres → the
  two lobes are a strong property **of the projection**.
- Full space: silhouette k=2 = 0.016–0.030, sep-ratio 0.25–0.37 (centroid distance
  is *smaller* than the within-cluster radius) → a continuum, not two blobs.
  k=2 is "best" only in the weak sense that one dominant axis exists; magnitude
  says the split is diffuse. **No genre shows genuine two-cluster structure in
  1998-d.**
- Action cross-space: sil(3-D partition, full space) = **0.040** (11× weaker than
  in 3-D); ARI(3D,full) = 0.489; 10-NN coherence in full space = **0.922** under
  the 3-D partition vs null 0.564 (0.819 under the full-space partition) → the
  axis is locally real (neighbours agree) but globally overlapping.

## 2. What the axis is — hypothesis verdicts (Action)

| hypothesis | verdict | evidence |
|---|---|---|
| Repeated linguistic templates | **decisive** | "X is a YEAR … film" intro: 3-D lobe-1 = 92.3% vs lobe-0 = 0.0%; "directed by" 88.4% vs 0.0%; "stars" 55.9% vs 0.4%; teaser openings 2.5% vs 40.3%. **All 619 encyclopedic-Action overviews (100%) fall in the small 3-D lobe** (671 titles, 92.3% encyclopedic). |
| Overview length | **strong** | mean 445.6 vs 288.5 chars (full split); 508.4 vs 275.9 (3-D split); ML mean 370 vs TMDB 263 — length and style are the same axis. |
| Data source | **strong but not pure** | small lobe 89.7% MovieLens (full) / 98.4% (3-D); large lobe still 36.4% TMDB. Encyclopedic style by source: ML 34.6% vs TMDB 0.3% — style is a property of the overview *text*, source predicts it but doesn't determine it. |
| Release decade | **moderate, confounded** | small lobe: 31.6% 2000s + 30.7% 2010s, only 5.2% 2020s (0.3% in 3-D); large lobe 23.3% 2020s. Year means nearly equal (2004.1 vs 2002.0) — distributions differ. 2020s titles are 100% TMDB (432 titles: 430/432 in 3-D large lobe). |
| Popularity | **moderate, confounded** | TMDB vote-count median 520 vs 300; MovieLens rating-count median 12 vs 3 (the within-ML gap shows the effect isn't only a scale artefact). Avg rating ≈ equal (3.235 vs 3.204). |
| Media type | **weak** | phi = −0.16 (full) / −0.23 (3-D); small lobe 93.7%/98.5% movies; 97% of the 364 TV titles sit in the large lobe. |
| Secondary genres | **weak** | lifts in small lobe: IMAX 2.34 (n=70), War 1.74, Sci-Fi 1.62, Romance 1.41; large lobe: Crime 1.20, Animation 1.17. |

Confounding structure: source ⟂ decade (2020s TMDB-only; ML pre-2020) ⟂ style
(encyclopedic ≈ ML-only) ⟂ length (ML longer) ⟂ type (TMDB adds TV) ⟂ popularity.
The analysis cannot attribute the split to any single cause — it tracks all of them
simultaneously, which is exactly what a corpus-provenance axis looks like.

## 3. Genre-generality

Encyclopedic-frac under each genre's 3-D k=2 split: Comedy 0.867/0.001, Drama
0.888/0.001, Action 0.923/0.000, Crime 0.915/0.000, Horror 0.977/0.000, Adventure
0.943/0.000 — near-perfect style separation in 6/9 genres. Animation partial
(0.482/0.000); Documentary (0.056/0.021) and Sci-Fi (0.041/0.000) split on other
axes. The multi-genre "two clusters" appearance is therefore a projection +
corpus-style property, not genre-specific semantics.

## 4. Representative examples

Small 3-D lobe / full-c1 (encyclopedic; all MovieLens except one):
- *Edge of Tomorrow* (2014): "Edge of Tomorrow is a 2014 American military science
  fiction action film directed by Doug Liman and written by…"
- *The Fifth Element* (1997), *Terminator Salvation* (2009), *Oblivion* (2013),
  *World War Z* (2013), *The Island* (2005), *Kingsman: The Golden Circle* (2017),
  *Last Action Hero* (1993) — all "X is a YEAR … film directed by … stars …".
- Exception proving text-not-provenance: *Prometheus* (2012, MovieLens) sits in
  full-c1 with a teaser-style overview.

Large lobe / full-c0 (heterogeneous):
- *Ninja: Shadow of a Tear* (2013), *The Raid: Redemption* (2011), *Hard-Boiled*
  (1992), *Jawan* (2023), *Pathaan* (2023), *Coolie* (2025), *The Furious* (2026),
  *In the Name of the King III* (2014), *K* (2012, TV), *Insurgent* (2015).
- 3-D large-lobe nearest: *Chill Factor* (1999), *Unstoppable* (2010), *Fortress*
  (1992), *Red Eagle* (2009, TMDB TV), *Undisputed III* (2010) — teaser/plot blurbs.

## 5. Limitations

- Cluster-validity evidence is silhouette + sep-ratio + NN-coherence (one family
  of criteria); a density-mode test (dip statistic, HDBSCAN) was not run, but the
  17× silhouette gap and sep-ratio < 1 are consistent and sufficient to reject
  "two dense clusters" in 1998-d.
- Style regexes are heuristic families; 38.9% of ML / 61.5% of TMDB overviews match
  no family ("other").
- Overview provenance (Wikipedia fallback for MovieLens) is inferred from documented
  app behaviour + the 34.6%/0.3% style split, not from DB metadata.
- Source/decade/style/length/type/popularity are mutually confounded; no causal
  ordering is claimed.
- 3-D coordinates are the frontend export's (verified identical to what the
  visualisation renders); PCA basis is global, genres are subsets of one projection.

## Artifacts (scratch workspace, not in repo)

`…/T/opencode/cluster-research/`: `analyzer/Program.cs` (stages load|sweep|deep),
`findings-sweep.json`, `findings-deep.json`, `partitions.json`, `meta.tsv` (DB dump).
Reproduce: `dotnet run -c Release -- sweep` then `-- deep` (read-only; ~20 s).