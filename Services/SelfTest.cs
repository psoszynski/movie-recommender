using System.Text.Json;

namespace MovieRecommender.Services;

/// <summary>
/// Regression tests for the benchmark's mathematical core — pure functions checked
/// against independently computed reference results. No database, no Ollama, no
/// network: run with `dotnet run -- selftest`.
///
/// The 3-D neighbour test exists because the first PCA benchmark run was corrupted by
/// an inverted priority queue: PriorityQueue is a MIN-heap, so storing raw distances
/// made the peek the FARTHEST held point and evicted the closest candidate instead.
/// Storing negated distances (and comparing -dist &gt; peek) restores "keep the k
/// smallest". These checks fail loudly if that invariant ever regresses.
/// </summary>
internal static class SelfTest
{
    private static int _passed, _failed;

    public static int Run()
    {
        _passed = _failed = 0;
        Console.WriteLine("selftest — mathematical regression checks (no DB / no Ollama)");
        Console.WriteLine();

        NeighbourHeaps();
        CosineNeighbours();
        RandomBaselines();
        PcaMaths();
        PayloadSerialisation();

        Console.WriteLine();
        Console.WriteLine($"selftest: {_passed} passed, {_failed} failed.");
        return _failed == 0 ? 0 : 1;
    }

    // ---- euclidean neighbours in 3-D: the heap must keep the k SMALLEST distances ----
    private static void NeighbourHeaps()
    {
        Console.WriteLine("NearestNeighbours3d (euclidean, PCA-space view):");

        // Points on a line; from the origin the nearest are indices 1 and 2 (dist 1, 2).
        // An inverted heap keeps the FARTHEST (indices 3, 4 → dist 8, 9) instead.
        var line = new double[][] { [0, 0, 0], [1, 0, 0], [2, 0, 0], [8, 0, 0], [9, 0, 0] };
        var nn = GenreDiscoveryBenchmark.NearestNeighbours3d(line, 2, CancellationToken.None);
        Check("keeps the two nearest, nearest-first", Seq(nn[0], [1, 2]));
        Check("never returns the movie itself", !nn[0].Contains(0) && !nn[1].Contains(1));

        // Eviction path: the closest points arrive AFTER the heap has filled, so a
        // far candidate must be evicted once closer ones show up.
        var late = new double[][] { [0, 0, 0], [9, 0, 0], [0.1, 0, 0], [0.2, 0, 0], [8, 0, 0] };
        var nn2 = GenreDiscoveryBenchmark.NearestNeighbours3d(late, 2, CancellationToken.None);
        Check("evicts far candidates when closer ones arrive", Seq(nn2[0], [2, 3]));

        // k = n-1 must return every other point, sorted by distance.
        var nn3 = GenreDiscoveryBenchmark.NearestNeighbours3d(line, 4, CancellationToken.None);
        Check("k = n-1 returns all others, ordered", Seq(nn3[0], [1, 2, 3, 4]));

        // Ties: equal distances must not crash or duplicate; the set is what matters.
        var tie = new double[][] { [0, 0, 0], [1, 0, 0], [-1, 0, 0], [2, 0, 0] };
        var nn4 = GenreDiscoveryBenchmark.NearestNeighbours3d(tie, 2, CancellationToken.None);
        Check("ties produce k distinct neighbours",
            nn4[0].Distinct().Count() == 2 && !nn4[0].Contains(0));
    }

    // ---- cosine neighbours in the full space: similarity heap, self excluded ----
    private static void CosineNeighbours()
    {
        Console.WriteLine();
        Console.WriteLine("NearestNeighbours (cosine, full-dimensional):");

        // x1 is almost parallel to x0, x3 is 45°, x2 is orthogonal.
        var x = new float[][] { [1, 0], [0.9f, 0.1f], [0, 1], [1, 1] };
        var norms = x.Select(v => Math.Sqrt(v.Sum(f => (double)f * f))).ToArray();
        var nn = GenreDiscoveryBenchmark.NearestNeighbours(x, norms, 2, CancellationToken.None);

        // Independent reference: cosine similarity, ordered descending, self skipped.
        double Sim(int a, int b)
        {
            double dot = 0, na = 0, nb = 0;
            for (var j = 0; j < x[a].Length; j++) { dot += (double)x[a][j] * x[b][j]; na += (double)x[a][j] * x[a][j]; nb += (double)x[b][j] * x[b][j]; }
            return dot / Math.Sqrt(na * nb);
        }
        var reference = Enumerable.Range(1, 3)
            .OrderByDescending(j => Sim(0, j)).ToArray(); // 1, 3, 2 → top-2 = [1, 3]
        Check("ranks by cosine similarity, nearest-first", Seq(nn[0], reference.Take(2).ToArray()));
        Check("never returns the movie itself", !nn[0].Contains(0));

        // Each row must get its own k neighbours (not shared state across rows).
        // Row 1's nearest is 0 (cos ≈ 0.994); row 2's is 3 (cos ≈ 0.707);
        // row 3's is 1 (cos ≈ 0.781 — slightly closer than row 0's ≈ 0.707).
        var nnAll = GenreDiscoveryBenchmark.NearestNeighbours(x, norms, 1, CancellationToken.None);
        Check("per-row results are independent",
            nnAll[1][0] == 0 && nnAll[2][0] == 3 && nnAll[3][0] == 1);
    }

    // ---- random baseline: exact expectation over distinct-movie pairs ----
    private static void RandomBaselines()
    {
        Console.WriteLine();
        Console.WriteLine("RandomBaseline (self-pairs excluded):");

        // Three movies, genres A|B, A|C, B|C. First genres A, A, B →
        // P(first genre shared) = (2·1 + 1·0) / (3·2) = 1/3.
        // Every ordered distinct pair shares a genre → any = 1.
        // Pairwise Jaccard is 1/3 for all six ordered pairs → mean 1/3.
        var sets = new[] { new[] { "A", "B" }, new[] { "A", "C" }, new[] { "B", "C" } };
        var first = new[] { "A", "A", "B" };
        var b = GenreDiscoveryBenchmark.RandomBaseline(sets, first);
        Check("first-genre expectation excludes self-pairs", Close(b.FirstGenre, 1.0 / 3.0));
        Check("any-shared expectation is 1 for fully overlapping pairs", Close(b.AnyShared, 1.0));
        Check("jaccard expectation averages pairwise jaccard", Close(b.Jaccard, 1.0 / 3.0));

        // Three identical movies: every distinct pair shares everything → all 1.
        var same = new[] { new[] { "A" }, new[] { "A" }, new[] { "A" } };
        var b2 = GenreDiscoveryBenchmark.RandomBaseline(same, new[] { "A", "A", "A" });
        Check("identical corpus → baseline 1", Close(b2.FirstGenre, 1.0) && Close(b2.AnyShared, 1.0) && Close(b2.Jaccard, 1.0));
    }

    // ---- PCA: dominant direction, projection, unit-cube fit ----
    private static void PcaMaths()
    {
        Console.WriteLine();
        Console.WriteLine("Pca (shared power-iteration implementation):");

        // Data spread strongly along x, barely along y/z → component 1 ≈ x-axis and
        // must explain the overwhelming majority of the variance.
        var rng = new Random(1);
        var data = Enumerable.Range(0, 200)
            .Select(i => new double[] { i * 0.5, (rng.NextDouble() - 0.5) * 0.01, (rng.NextDouble() - 0.5) * 0.01 })
            .ToArray();
        var basis = Pca.PrincipalComponents(data, 2, CancellationToken.None);
        var variance = basis.ExplainedVariance;
        Check("first component is the dominant axis", Math.Abs(basis.Vectors[0][0]) > 0.99);
        Check("variance is ordered and sums to ≤ 1", variance[0] > variance[1] && variance.Sum() <= 1.0 + 1e-9);
        Check("dominant axis explains nearly all variance", variance[0] > 0.99);

        // Project: a point far along x lands far on component 1, ~0 on component 2.
        var coords = Pca.Project([50, 0, 0], basis);
        Check("projection recovers coordinates on the basis", Math.Abs(coords[0]) > 40 && Math.Abs(coords[1]) < 1);

        // Unit-cube fit: uniform scale+shift keeps everything inside [-1, 1]³ and
        // preserves the ordering of pairwise distances (single shared factor).
        var cube = new double[][] { [0, 0, 0], [4, 1, 2], [-2, 3, 0.5] };
        var (factor, _) = Pca.NormaliseToUnitCube(cube);
        Check("unit-cube fit stays inside [-1, 1]",
            cube.All(c => c.All(v => v >= -1.0 - 1e-9 && v <= 1.0 + 1e-9)));
        Check("single shared factor keeps aspect ratio", factor > 0);
    }

    // ---- payload serialisation -------------------------------------------------------
    // The first corrected run crashed here: a `required` member that also carries
    // [JsonIgnore] makes System.Text.Json throw "marked required but does not specify
    // a setter" at serialize time (ignored members get no init-setter wired). This
    // builds a real DatasetResult and serialises it with the production options.
    private static void PayloadSerialisation()
    {
        Console.WriteLine();
        Console.WriteLine("Payload serialisation (System.Text.Json):");

        var ds = new GenreDiscoveryBenchmark.DatasetResult
        {
            Name = "t", Corpus = "c", Count = 2,
            ExplainedVariance = [0.6, 0.3], CumulativeVariance = [0.6, 0.9],
            Purity = [0.5], Any = [0.5], Jaccard = [0.5], PurityPca = [0.4], Preservation = [0.1],
            ConfidenceIntervals = [new GenreDiscoveryBenchmark.Ci("purity", 1, 0.5, 0.4, 0.6)],
            PerGenre = new() { ["Drama"] = new GenreDiscoveryBenchmark.GenreStat(2, 0.5) },
            Confusion = new GenreDiscoveryBenchmark.ConfusionMatrix(["Drama"], 1, [[1]]),
            Baseline = new GenreDiscoveryBenchmark.Baseline(0.15, 0.5, 0.1),
            PurityMovies = [[0.5]], AnyMovies = [[0.5]], JaccardMovies = [[0.5]],
            PurityPcaMovies = [[0.4]], PreservationMovies = [[0.1]],
        };

        string json;
        try
        {
            json = JsonSerializer.Serialize(ds, new JsonSerializerOptions { PropertyNamingPolicy = JsonNamingPolicy.CamelCase });
            Check("DatasetResult serialises without throwing", true);
        }
        catch (Exception err)
        {
            Console.WriteLine($"        {err.GetType().Name}: {err.Message}");
            Check("DatasetResult serialises without throwing", false);
            return;
        }
        Check("ignored per-movie arrays stay out of the JSON",
            !json.Contains("\"purityMovies\"", StringComparison.Ordinal)
            && !json.Contains("\"anyMovies\"", StringComparison.Ordinal)
            && !json.Contains("\"jaccardMovies\"", StringComparison.Ordinal)
            && !json.Contains("\"purityPcaMovies\"", StringComparison.Ordinal)
            && !json.Contains("\"preservationMovies\"", StringComparison.Ordinal));
        Check("aggregates, CIs and baseline are present",
            json.Contains("\"purity\"", StringComparison.Ordinal)
            && json.Contains("\"confidenceIntervals\"", StringComparison.Ordinal)
            && json.Contains("\"baseline\"", StringComparison.Ordinal));
    }

    // ---- tiny assertion helpers ------------------------------------------------------
    private static void Check(string name, bool ok)
    {
        if (ok) { _passed++; Console.WriteLine($"  PASS  {name}"); }
        else { _failed++; Console.WriteLine($"  FAIL  {name}"); }
    }

    private static bool Seq(int[] a, int[] b) => a.Length == b.Length && a.Zip(b).All(p => p.First == p.Second);

    private static bool Close(double a, double b, double tol = 1e-9) => Math.Abs(a - b) <= tol;
}