using System.Buffers.Binary;
using System.Diagnostics;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using MovieRecommender.Data;
using MovieRecommender.Models;

namespace MovieRecommender.Services;

/// <summary>
/// Phase 5: quantitative comparison of Experiment A (full-metadata embeddings, the
/// production baseline) and Experiment B (content-only: title + overview).
///
/// Everything is evaluated in the original 1998-d space with cosine similarity; the
/// PCA-3-D view is measured separately (purity + neighbour preservation) to show how
/// much of the structure survives the projection. Genre labels are used ONLY here —
/// they never influenced how Experiment B's vectors were generated.
///
/// Metrics (per dataset):
///   * genre purity@k (k = 1, 5, 10, 20): fraction of a movie's k nearest neighbours
///     whose FIRST genre equals the movie's first genre (matches the visualisation's
///     colour rule). The movie itself is never its own neighbour.
///   * multi-label agreement@k: any-shared-genre rate and mean Jaccard of genre sets.
///   * PCA-3-D: purity@k over euclidean neighbours of the projected points, plus
///     neighbour preservation@k = |top-k(full) ∩ top-k(PCA)| / k.
///   * explained variance of each principal component + cumulative.
///   * per-genre purity@10 and a first-genre confusion matrix over top-10 edges.
///   * random baseline: expected purity if neighbours were drawn i.i.d. from the
///     corpus's actual genre distribution (exact, over genre-set signature pairs).
///   * 95% bootstrap CIs (1000 resamples over per-movie values, seed 7).
///
/// Memory: neighbours are computed row-by-row with a bounded min-heap — the n×n
/// distance matrix is never materialised. Datasets are evaluated one at a time.
/// </summary>
public sealed class GenreDiscoveryBenchmark(
    MovieDbContext db,
    ILogger<GenreDiscoveryBenchmark> log)
{
    private const int KMax = 20;
    private static readonly int[] Ps = [1, 5, 10, 20];
    private const int Resamples = 1000;
    private const int BootstrapSeed = 7;

    public async Task RunAsync(string outputPath, CancellationToken ct)
    {
        var sw = Stopwatch.StartNew();
        var d = EmbeddingConfig.Dimensions;

        // ---- Corpus: every embedded title, with the labels used for evaluation ----
        var rows = await db.Movies
            .Where(m => m.Embedding != null)
            .OrderBy(m => m.MovieId)
            .Select(m => new
            {
                m.MovieId, m.Genres,
                HasOverview = m.Overview != null && m.Overview != "",
                Embedding = m.Embedding!.Value,
            })
            .ToListAsync(ct);
        log.LogInformation("Corpus: {N} embedded titles ({Sub} with a non-empty overview)",
            rows.Count, rows.Count(r => r.HasOverview));

        var allVectors = rows.Select(r => r.Embedding.Memory.ToArray()).ToArray();
        var allIds = rows.Select(r => r.MovieId).ToArray();
        var allGenres = rows.Select(r => r.Genres).ToArray();
        var overviewMask = rows.Select(r => r.HasOverview).ToArray();

        // ---- Experiment A: full corpus, and the subset with identical ids to B ----
        var aFull = Evaluate("fullMetadata", "every embedded title", allIds, allGenres, allVectors, ct);
        var subIds = allIds.Where((_, i) => overviewMask[i]).ToArray();
        var subGenres = allGenres.Where((_, i) => overviewMask[i]).ToArray();
        var subVectors = allVectors.Where((_, i) => overviewMask[i]).ToArray();
        var aSub = Evaluate("fullMetadataSubset", "movies with a non-empty overview (ids identical to content-only)", subIds, subGenres, subVectors, ct);

        // ---- Experiment B: content-only cache (read-only; never re-embedded here) ----
        var cacheDir = Path.Combine(
            Environment.GetEnvironmentVariable("MOVIEREC_EXPERIMENTS_DIR")
            ?? Path.Combine(Directory.GetCurrentDirectory(), "experiments", "genre-discovery"),
            "full");
        var (bIdsAll, bVectorsAll) = ReadExperimentCache(cacheDir, d);
        // The cache outlives corpus edits: ledgered ids may no longer be in the database
        // (e.g. rows removed by the TMDB-only cleanup). Keep only the rows whose id
        // still exists, in ledger order, so the A/B comparison stays valid.
        var dbIdSet = allIds.ToHashSet();
        var kept = Enumerable.Range(0, bIdsAll.Length).Where(i => dbIdSet.Contains(bIdsAll[i])).ToArray();
        if (kept.Length != bIdsAll.Length)
            log.LogInformation("Experiment cache: {Kept} of {Total} ledgered vectors are still in the corpus; the rest are ignored.",
                kept.Length, bIdsAll.Length);
        // The ledger is append-only across runs, so its order need NOT match the
        // database's MovieId order. Align B to the overview subset by id — set
        // membership first, then reorder — so the paired A/B comparison below stays
        // valid no matter what order the cache happened to be built in.
        var subIdSet = subIds.ToHashSet();
        var bIdSet = kept.Select(i => bIdsAll[i]).ToHashSet();
        var missing = subIdSet.Count(id => !bIdSet.Contains(id));
        var extra = bIdSet.Count(id => !subIdSet.Contains(id));
        if (missing != 0 || extra != 0)
            throw new InvalidOperationException(
                $"Experiment B cache membership does not match the overview subset ({missing} missing, {extra} unexpected) — the A/B comparison would be invalid. Re-run `experiment-embed`.");
        var vecById = new Dictionary<int, float[]>(bIdSet.Count);
        foreach (var i in kept) vecById[bIdsAll[i]] = bVectorsAll[i];
        var bIds = subIds;
        var bVectors = subIds.Select(id => vecById[id]).ToArray();
        var genreById = allIds.Zip(allGenres).ToDictionary(p => p.First, p => p.Second);
        var bGenres = bIds.Select(id => genreById[id]).ToArray();
        var bRes = Evaluate("contentOnly", "title + overview only (Experiment B cache)", bIds, bGenres, bVectors, ct);

        // ---- Write machine-readable results ------------------------------------------
        var payload = new
        {
            generatedAt = DateTime.UtcNow,
            model = EmbeddingConfig.ModelName,
            dimensions = d,
            pcaSeed = 42,
            bootstrap = new { resamples = Resamples, seed = BootstrapSeed, level = 0.95 },
            neighbourRule = "k nearest by cosine similarity in the 1998-d space; the movie itself excluded",
            purityDefinition = "fraction of the k nearest neighbours whose FIRST genre equals the movie's first genre",
            kValues = Ps,
            preservationKValues = new[] { 10, 20 },
            datasets = new object[] { aFull, aSub, bRes },
            // Paired A-vs-B differences on the identical movie set (contentOnly −
            // fullMetadataSubset, per movie). Mean is the difference of the two means;
            // the CI resamples movie indices once and applies them to both sides.
            pairedComparison = new
            {
                note = "contentOnly minus fullMetadataSubset, per movie; 95% paired bootstrap CI",
                purity = PairedBootstrap("purity", Ps, aSub.PurityMovies, bRes.PurityMovies),
                anySharedGenre = PairedBootstrap("anySharedGenre", Ps, aSub.AnyMovies, bRes.AnyMovies),
                jaccard = PairedBootstrap("jaccard", Ps, aSub.JaccardMovies, bRes.JaccardMovies),
                purityPca3d = PairedBootstrap("purityPca3d", Ps, aSub.PurityPcaMovies, bRes.PurityPcaMovies),
                preservation = PairedBootstrap("preservation", new[] { 10, 20 }, aSub.PreservationMovies, bRes.PreservationMovies),
            },
        };
        Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(outputPath))!);
        await File.WriteAllTextAsync(outputPath,
            JsonSerializer.Serialize(payload, new JsonSerializerOptions
            {
                WriteIndented = true,
                PropertyNamingPolicy = JsonNamingPolicy.CamelCase, // consistent with the anon payload above
            }), ct);

        sw.Stop();
        log.LogInformation("Wrote {Path} in {Sec:F0}s.", outputPath, sw.Elapsed.TotalSeconds);
        PrintSummary(aFull, aSub, bRes);
    }

    // ---- per-dataset evaluation -------------------------------------------------------

    private DatasetResult Evaluate(string name, string corpus, int[] ids, string[] genres, float[][] vectors, CancellationToken ct)
    {
        log.LogInformation("Evaluating {Name} ({N} movies)…", name, ids.Length);
        var n = ids.Length;
        var norms = vectors.Select(v => Math.Sqrt(v.Sum(f => (double)f * f))).ToArray();

        // Exact top-KMax neighbours by cosine in the full space (row-by-row min-heaps).
        var nnFull = NearestNeighbours(vectors, norms, KMax, ct);

        // PCA (same shared implementation as the visualisation export).
        var centred = new double[n][];
        var mean = new double[vectors[0].Length];
        foreach (var v in vectors) for (var j = 0; j < mean.Length; j++) mean[j] += v[j];
        for (var j = 0; j < mean.Length; j++) mean[j] /= n;
        for (var i = 0; i < n; i++)
        {
            centred[i] = new double[mean.Length];
            for (var j = 0; j < mean.Length; j++) centred[i][j] = vectors[i][j] - mean[j];
        }
        var basis = Pca.PrincipalComponents(centred, 3, ct);
        var coords = new double[n][];
        for (var i = 0; i < n; i++) coords[i] = Pca.Project(centred[i], basis);

        // Euclidean neighbours of the projected points (self excluded).
        var nnPca = NearestNeighbours3d(coords, KMax, ct);

        var first = genres.Select(g => g.Length == 0 ? "" : g.Split('|')[0]).ToArray();
        var sets = genres.Select(g => g.Length == 0 ? [] : g.Split('|')).ToArray();

        var purityFull = PurityPerMovie(nnFull, first);
        var anyFull = AnyPerMovie(nnFull, sets);
        var jacFull = JaccardPerMovie(nnFull, sets);
        var purityPca = PurityPerMovie(nnPca, first);
        var preservation = PreservationPerMovie(nnFull, nnPca);

        var result = new DatasetResult
        {
            Name = name,
            Corpus = corpus,
            Count = n,
            ExplainedVariance = basis.ExplainedVariance,
            CumulativeVariance = Cumulative(basis.ExplainedVariance),
            Purity = Averages(purityFull),
            Any = Averages(anyFull),
            Jaccard = Averages(jacFull),
            PurityPca = Averages(purityPca),
            Preservation = Averages(preservation),
            ConfidenceIntervals =
            [
                .. BootstrapAll("purity", Ps, purityFull),
                .. BootstrapAll("anySharedGenre", Ps, anyFull),
                .. BootstrapAll("jaccard", Ps, jacFull),
                .. BootstrapAll("purityPca3d", Ps, purityPca),
                .. BootstrapAll("preservation", [10, 20], preservation),
            ],
            PerGenre = PerGenrePurity(first, purityFull[2]), // k = 10
            Confusion = Confusion(first, nnFull, 10),
            Baseline = RandomBaseline(sets, first),
            // Per-movie arrays kept in memory (not serialised) for the paired A-vs-B CIs.
            PurityMovies = purityFull,
            AnyMovies = anyFull,
            JaccardMovies = jacFull,
            PurityPcaMovies = purityPca,
            PreservationMovies = preservation,
        };
        log.LogInformation("  {Name}: purity@10 {P:P1} (baseline {B:P1}), PCA preserves {Pres:P1} of top-10",
            name, result.Purity[2], result.Baseline.FirstGenre, result.Preservation[0]);
        return result;
    }

    internal static int[][] NearestNeighbours(float[][] x, double[] norms, int k, CancellationToken ct)
    {
        var n = x.Length;
        var nn = new int[n][];
        Parallel.For(0, n, new ParallelOptions { CancellationToken = ct }, i =>
        {
            var best = new PriorityQueue<int, double>(); // min-heap on similarity
            for (var j = 0; j < n; j++)
            {
                if (j == i) continue; // a movie is never its own neighbour
                var sim = Pca.Dot(x[i], x[j]) / (norms[i] * norms[j]);
                if (best.Count < k) best.Enqueue(j, sim);
                else if (best.TryPeek(out _, out var worst) && sim > worst) { best.Dequeue(); best.Enqueue(j, sim); }
            }
            nn[i] = best.UnorderedItems.OrderByDescending(p => p.Priority).Select(p => p.Element).ToArray();
        });
        return nn;
    }

    internal static int[][] NearestNeighbours3d(double[][] coords, int k, CancellationToken ct)
    {
        var n = coords.Length;
        var nn = new int[n][];
        Parallel.For(0, n, new ParallelOptions { CancellationToken = ct }, i =>
        {
            // Keep the k SMALLEST euclidean distances. PriorityQueue is a MIN-heap, so we
            // store the NEGATED distance: the heap's peek is then the LARGEST distance so
            // far — exactly the element a closer candidate must evict. (Storing the raw
            // distance would make the peek the smallest and evict the closest — inverted.)
            var best = new PriorityQueue<int, double>();
            for (var j = 0; j < n; j++)
            {
                if (j == i) continue;
                double dist = 0;
                for (var c = 0; c < 3; c++) { var dd = coords[i][c] - coords[j][c]; dist += dd * dd; }
                if (best.Count < k) best.Enqueue(j, -dist);
                else if (best.TryPeek(out _, out var worstNeg) && -dist > worstNeg) { best.Dequeue(); best.Enqueue(j, -dist); }
            }
            // Largest (-dist) first == smallest dist first == nearest first.
            nn[i] = best.UnorderedItems.OrderByDescending(p => p.Priority).Select(p => p.Element).ToArray();
        });
        return nn;
    }

    // Per-movie value arrays, one per k in Ps — the unit of both aggregation and
    // bootstrap resampling. Purity: fraction of top-k neighbours whose FIRST genre
    // equals the movie's first genre (the visualisation's colour rule).
    private static double[][] PurityPerMovie(int[][] nn, string[] first)
        => Ps.Select(k => first.Select((f, i) => nn[i].Take(k).Count(j => first[j] == f) / (double)k).ToArray()).ToArray();

    // Any: fraction of top-k neighbours sharing ANY genre with the movie.
    private static double[][] AnyPerMovie(int[][] nn, string[][] sets)
        => Ps.Select(k => sets.Select((s, i) => nn[i].Take(k).Count(j => s.Intersect(sets[j]).Any()) / (double)k).ToArray()).ToArray();

    // Jaccard: mean genre-set Jaccard similarity over top-k neighbours.
    private static double[][] JaccardPerMovie(int[][] nn, string[][] sets)
        => Ps.Select(k => sets.Select((s, i) => nn[i].Take(k).Average(j => Jaccard(s, sets[j]))).ToArray()).ToArray();

    private static double Jaccard(string[] a, string[] b)
    {
        if (a.Length == 0 && b.Length == 0) return 1.0; // identical empty sets
        var union = a.Union(b).Count();
        return union == 0 ? 1.0 : (double)a.Intersect(b).Count() / union;
    }

    // |top-k(full) ∩ top-k(PCA-3D)| / k per movie, for k in {10, 20}
    private static double[][] PreservationPerMovie(int[][] nnFull, int[][] nnPca)
        => new[] { 10, 20 }.Select(k => Enumerable.Range(0, nnFull.Length)
            .Select(i => nnFull[i].Take(k).Intersect(nnPca[i].Take(k)).Count() / (double)k).ToArray()).ToArray();

    private static Dictionary<string, GenreStat> PerGenrePurity(string[] first, double[] purityPerMovie)
        => first.Select((f, i) => (f, i)).GroupBy(x => x.f)
            .ToDictionary(g => g.Key, g => new GenreStat(g.Count(), g.Average(x => purityPerMovie[x.i])));

    // rows = true first genre, cols = neighbour first genre; counts over top-k edges
    private static ConfusionMatrix Confusion(string[] first, int[][] nn, int k)
    {
        var genres = first.GroupBy(f => f).OrderByDescending(g => g.Count()).Select(g => g.Key).ToArray();
        var index = genres.Select((g, i) => (g, i)).ToDictionary(x => x.g, x => x.i);
        var matrix = new int[genres.Length][];
        for (var r = 0; r < genres.Length; r++) matrix[r] = new int[genres.Length];
        foreach (var (f, i) in first.Select((f, i) => (f, i)))
            foreach (var j in nn[i].Take(k)) matrix[index[f]][index[first[j]]]++;
        return new ConfusionMatrix(genres, k, matrix);
    }

    // Expected agreement if a neighbour were drawn uniformly among the OTHER movies
    // (self-pairs excluded — a movie is never its own neighbour). Exact over genre
    // counts and genre-set signature groups.
    internal static Baseline RandomBaseline(string[][] sets, string[] first)
    {
        var n = sets.Length;
        var denom = (double)n * (n - 1); // ordered pairs of distinct movies
        // P(two distinct movies share their first genre) = Σ_g c_g(c_g−1) / n(n−1)
        var firstGenre = first.GroupBy(f => f)
            .Sum(g => (double)g.Count() * (g.Count() - 1)) / denom;
        var bySig = Enumerable.Range(0, sets.Length)
            .GroupBy(i => string.Join('|', sets[i]))
            .ToDictionary(g => g.Key, g => (Set: sets[g.First()], Count: g.Count()));
        double any = 0, jac = 0;
        foreach (var ka in bySig.Keys)
            foreach (var kb in bySig.Keys)
            {
                var a = bySig[ka];
                var b = bySig[kb];
                // Ordered distinct-movie pairs between the two signature groups; within a
                // single group the i==j self-pairs are removed.
                var pairs = ka == kb ? (double)a.Count * (a.Count - 1) : (double)a.Count * b.Count;
                var p = pairs / denom;
                if (a.Set.Intersect(b.Set).Any()) any += p;
                jac += p * Jaccard(a.Set, b.Set);
            }
        return new Baseline(firstGenre, any, jac);
    }

    // 95% percentile bootstrap CI: resample movies (with replacement), recompute the
    // mean, keep the 2.5/97.5 percentiles. The movie is the resampling unit.
    private static Ci Bootstrap(string metric, int k, double[] values)
    {
        var mean = values.Average();
        var rng = new Random(BootstrapSeed);
        var means = new double[Resamples];
        for (var r = 0; r < Resamples; r++)
        {
            double s = 0;
            for (var i = 0; i < values.Length; i++) s += values[rng.Next(values.Length)];
            means[r] = s / values.Length;
        }
        Array.Sort(means);
        return new Ci(metric, k, mean, means[(int)(0.025 * Resamples)], means[(int)(0.975 * Resamples)]);
    }

    private static Ci[] BootstrapAll(string metric, int[] ks, double[][] perMovie)
        => ks.Select((k, ki) => Bootstrap(metric, k, perMovie[ki])).ToArray();

    // Paired 95% bootstrap CI for the mean per-movie difference B − A between two datasets
    // whose movies are aligned index-for-index. Resampling picks movie indices once and
    // applies the SAME indices to both sides, so the pairing (and thus the covariance)
    // is preserved — a plain difference-of-means CI would ignore it.
    private static Ci[] PairedBootstrap(string metric, int[] ks, double[][] aMovies, double[][] bMovies)
    {
        var m = aMovies[0].Length; // movies, aligned by index
        var cis = new List<Ci>(ks.Length);
        foreach (var (k, ki) in ks.Select((k, ki) => (k, ki)))
        {
            var diff = new double[m];
            for (var i = 0; i < m; i++) diff[i] = bMovies[ki][i] - aMovies[ki][i];
            var mean = diff.Average();
            var rng = new Random(BootstrapSeed);
            var means = new double[Resamples];
            for (var r = 0; r < Resamples; r++)
            {
                double s = 0;
                for (var i = 0; i < m; i++) s += diff[rng.Next(m)];
                means[r] = s / m;
            }
            Array.Sort(means);
            cis.Add(new Ci(metric, k, mean, means[(int)(0.025 * Resamples)], means[(int)(0.975 * Resamples)]));
        }
        return cis.ToArray();
    }

    private static double[] Averages(double[][] perMovie)
        => perMovie.Select(row => row.Average()).ToArray();

    private static double[] Cumulative(double[] v)
    {
        var c = new double[v.Length];
        double s = 0;
        for (var i = 0; i < v.Length; i++) c[i] = s += v[i];
        return c;
    }

    private (int[] Ids, float[][] Vectors) ReadExperimentCache(string dir, int d)
    {
        var entriesPath = Path.Combine(dir, "entries.jsonl");
        var vectorsPath = Path.Combine(dir, "vectors.f32");
        if (!File.Exists(entriesPath) || !File.Exists(vectorsPath))
            throw new InvalidOperationException($"Experiment cache missing in {dir} — run `experiment-embed` first.");
        var ids = File.ReadLines(entriesPath)
            .Select(l => JsonDocument.Parse(l).RootElement.GetProperty("id").GetInt32()).ToArray();
        if (ids.Distinct().Count() != ids.Length)
            throw new InvalidOperationException("Experiment cache ledger contains duplicate movie ids — delete the cache folder and re-run `experiment-embed`.");
        var bytes = File.ReadAllBytes(vectorsPath);
        if (bytes.Length != (long)ids.Length * d * sizeof(float))
            throw new InvalidOperationException("vectors.f32 size does not match the ledger — run `experiment-embed` to repair.");
        var vectors = new float[ids.Length][];
        for (var i = 0; i < ids.Length; i++)
        {
            vectors[i] = new float[d];
            double norm = 0;
            for (var j = 0; j < d; j++)
            {
                vectors[i][j] = BinaryPrimitives.ReadSingleLittleEndian(bytes.AsSpan(i * d * 4 + j * 4, 4));
                if (!float.IsFinite(vectors[i][j]))
                    throw new InvalidOperationException($"Experiment cache has a non-finite value in vector {i} (movie {ids[i]}).");
                norm += (double)vectors[i][j] * vectors[i][j];
            }
            if (norm <= 0)
                throw new InvalidOperationException($"Experiment cache has a zero-norm vector for movie {ids[i]}.");
        }
        return (ids, vectors);
    }

    private static void PrintSummary(DatasetResult aFull, DatasetResult aSub, DatasetResult b)
    {
        string Row(string label, Func<DatasetResult, string> f) =>
            $"  {label,-28} A-full {f(aFull),7}   A-subset {f(aSub),7}   B {f(b),7}";
        Console.WriteLine();
        Console.WriteLine(Row("purity@10 (1998-d cosine)", r => $"{r.Purity[2]:P1}"));
        Console.WriteLine(Row("purity@10 (PCA 3-D euc)", r => $"{r.PurityPca[2]:P1}"));
        Console.WriteLine(Row("any-shared-genre@10", r => $"{r.Any[2]:P1}"));
        Console.WriteLine(Row("mean Jaccard@10", r => $"{r.Jaccard[2]:F3}"));
        Console.WriteLine(Row("neighbour preservation@10", r => $"{r.Preservation[0]:P1}"));
        Console.WriteLine(Row("PCA variance (3 dims)", r => $"{r.ExplainedVariance.Sum():P1}"));
        Console.WriteLine(Row("random baseline (first genre)", r => $"{r.Baseline.FirstGenre:P1}"));
    }

    // Serialised shape: aggregates only — the per-movie arrays stay in memory (they
    // are the bootstrap resampling unit and would bloat the JSON).
    internal sealed class DatasetResult
    {
        public required string Name { get; init; }
        public required string Corpus { get; init; }
        public required int Count { get; init; }
        public required double[] ExplainedVariance { get; init; }
        public required double[] CumulativeVariance { get; init; }
        public required double[] Purity { get; init; }       // mean per k in [1, 5, 10, 20]
        public required double[] Any { get; init; }
        public required double[] Jaccard { get; init; }
        public required double[] PurityPca { get; init; }
        public required double[] Preservation { get; init; } // mean per k in [10, 20]
        public required Ci[] ConfidenceIntervals { get; init; }
        public required Dictionary<string, GenreStat> PerGenre { get; init; }
        public required ConfusionMatrix Confusion { get; init; }
        public required Baseline Baseline { get; init; }

        // Per-movie value arrays ([k-index][movie]) — the paired-bootstrap resampling unit.
        // Deliberately not serialised: they would bloat the JSON without adding signal.
        // NOTE: deliberately NOT `required` — System.Text.Json does not wire an init-setter
        // for [JsonIgnore] members, so a `required` one throws "marked required but does not
        // specify a setter" at serialize time. See the selftest's serialisation check.
        [System.Text.Json.Serialization.JsonIgnore] public double[][] PurityMovies { get; init; } = [];
        [System.Text.Json.Serialization.JsonIgnore] public double[][] AnyMovies { get; init; } = [];
        [System.Text.Json.Serialization.JsonIgnore] public double[][] JaccardMovies { get; init; } = [];
        [System.Text.Json.Serialization.JsonIgnore] public double[][] PurityPcaMovies { get; init; } = [];
        [System.Text.Json.Serialization.JsonIgnore] public double[][] PreservationMovies { get; init; } = [];
    }

    internal sealed record Ci(string Metric, int K, double Mean, double Low, double High);
    internal sealed record GenreStat(int Count, double PurityAt10);
    internal sealed record ConfusionMatrix(string[] Genres, int K, int[][] Matrix);
    internal sealed record Baseline(double FirstGenre, double AnyShared, double Jaccard);
}