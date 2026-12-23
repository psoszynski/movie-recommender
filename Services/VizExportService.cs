using System.Buffers.Binary;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using MovieRecommender.Data;

namespace MovieRecommender.Services;

/// <summary>
/// Exports a compact JSON snapshot of the vector space for the interactive explainer page in
/// <c>docs/</c>. Nothing here is needed by the recommender itself; it exists so the web page can
/// show *real* data instead of a toy illustration.
///
/// The snapshot carries TWO embedding-input datasets side by side (same model, same 1998 dims):
///   * full        — Experiment A: title + year + genres + overview (production input)
///   * contentOnly — Experiment B: title + overview only, from the gitignored experiment cache
/// Each dataset gets its own PCA basis, exact neighbours and sample-query rankings; the movie
/// metadata itself is exported ONCE and shared. Raw embedding vectors are never exported for
/// the corpus — the browser only ever sees PCA coordinates and neighbour indices (the four
/// featured demo movies are the deliberate exception, keeping the bar and cosine-matrix
/// demonstrations working).
///
/// What it does:
///   1. Loads every embedded title (movies and series) with at least <c>minVotes</c> votes
///      (0 = everything; raise it to shrink the file and favour titles people recognise).
///   2. Runs PCA (1998 → 3) per dataset, so the browser can plot movies as points in 3-D. PCA is
///      a linear projection, so distances are only approximately preserved — the page says so.
///   3. For each movie computes its 5 nearest neighbours by cosine in the *full* 1998-d space of
///      that dataset, so hovering a point can show "true" neighbours vs. what the 3-D picture
///      suggests.
///   4. Embeds a handful of example queries ONCE (the query text is identical for both datasets)
///      and ranks them against each dataset's vectors with the same PCA basis per dataset, so the
///      page can animate "query lands here, nearest movies are these".
/// </summary>
public sealed class VizExportService(MovieDbContext db, EmbedService embed, ILogger<VizExportService> log)
{
    private static readonly string[] SampleQueries =
    [
        "a lonely robot left on an abandoned Earth falls in love",
        "hackers discover reality is a computer simulation",
        "a heist crew pulls one last job and it goes wrong",
        "coming-of-age summer romance in a small town",
        "space opera with a rebellion fighting an evil empire",
        "serial killer hunted by an FBI profiler",
    ];

    public async Task RunAsync(string outputPath, int minVotes, CancellationToken ct)
    {
        var rows = await db.Movies
            .Where(m => m.Embedding != null && m.VoteCount >= minVotes)
            .OrderBy(m => m.MovieId)
            .Select(m => new
            {
                m.MovieId, m.Title, m.Year, m.Genres, m.AvgRating, m.VoteCount, m.MediaType,
                Overview = m.Overview == null ? "" : m.Overview.Substring(0, 140),
                m.EmbeddingText,
                Embedding = m.Embedding!.Value,
            })
            .ToListAsync(ct);

        var n = rows.Count;
        var d = Models.EmbeddingConfig.Dimensions;
        var x = new float[n][];
        for (var i = 0; i < n; i++) x[i] = rows[i].Embedding.Memory.ToArray();

        // Experiment B vectors from the gitignored cache, matched to exported rows by movie id.
        var bByRow = LoadContentOnlyByRow(rows.Select(r => r.MovieId).ToArray());
        var bRowIdx = Enumerable.Range(0, n).Where(i => bByRow[i] != null).ToArray();
        log.LogInformation("Exporting {Count} titles with ≥{Min} votes ({B} with content-only vectors)",
            n, minVotes, bRowIdx.Length);

        // Sample queries are embedded ONCE — the query text is identical for both datasets;
        // only the document vectors being compared against differ.
        var queryVecs = new List<(string Text, float[] Vec, double QNorm)>();
        foreach (var q in SampleQueries)
        {
            var vec = (await embed.EmbedQueryAsync(q, ct)).Memory.ToArray();
            queryVecs.Add((q, vec, Math.Sqrt(vec.Sum(f => (double)f * f))));
        }

        var full = BuildDataset(Enumerable.Range(0, n).ToArray(), x, n, queryVecs, ct);
        VizDataset? contentOnly = bRowIdx.Length > 0
            ? BuildDataset(bRowIdx, bRowIdx.Select(i => bByRow[i]!).ToArray(), n, queryVecs, ct)
            : null;

        // ---- Featured movies with full vectors (for the "what is an embedding" bar demo and
        // the cosine-matrix demo). The raw-vector rule applies to the corpus; these four
        // examples are the accepted exception that keeps the educational demos working.
        // The two Spider-Man titles are the same franchise (near-identical vectors);
        // the other two are recent animation, for contrast.
        string[] featuredTitles = ["The Wild Robot", "Spider-Man: Across the Spider-Verse", "Spider-Man: Brand New Day", "Inside Out 2"];
        var featured = featuredTitles
            .Select(t => rows.FindIndex(r => r.Title == t))
            .Where(i => i >= 0)
            .Select(i => new { i, txt = rows[i].EmbeddingText, v = x[i].Select(f => Math.Round(f, 4)).ToArray() })
            .ToArray();

        // ---- Write ------------------------------------------------------------------------
        var payload = new
        {
            model = Models.EmbeddingConfig.ModelName,
            dimensions = d,
            exportedAt = DateTime.UtcNow,
            count = n,
            featured,
            // One shared metadata block; per-dataset geometry lives under `datasets`
            // (global-indexed arrays; null entries = movie absent from that dataset).
            movies = rows.Select((r, i) => new
            {
                id = r.MovieId,
                t = r.Title,
                y = r.Year,
                g = r.Genres,
                r = r.AvgRating is double a ? Math.Round(a, 2) : (double?)null,
                n = r.VoteCount,
                ty = r.MediaType,
                o = r.Overview,
            }),
            datasets = new Dictionary<string, VizDataset?>
            {
                ["full"] = full,
                ["contentOnly"] = contentOnly,
            },
        };

        Directory.CreateDirectory(Path.GetDirectoryName(Path.GetFullPath(outputPath))!);
        await using var fs = File.Create(outputPath);
        // camelCase so the record's properties (Count, Pca, Nn, …) serialise like the rest
        // of the payload; the anon-object keys are already lowercase and unaffected.
        await JsonSerializer.SerializeAsync(fs, payload, new JsonSerializerOptions
        {
            WriteIndented = false,
            PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        }, ct);
        log.LogInformation("Wrote {Path} ({Size:N0} bytes). PCA explains {Var:P1} (full) / {VarB} (content-only).",
            outputPath, fs.Length, full.ExplainedVariance.Sum(),
            contentOnly is null ? "n/a" : $"{contentOnly.ExplainedVariance.Sum():P1}");
    }

    // ---- helpers ----------------------------------------------------------------------------

    /// <summary>
    /// One dataset's precomputed geometry. <c>rows</c> are global movie indices (MovieIds in
    /// export order); the returned arrays are global-indexed too, with null where this dataset
    /// has no vector for that movie — so the browser can use one index for metadata and geometry.
    /// </summary>
    internal sealed record VizDataset(
        int Count,
        double[] ExplainedVariance,
        double[][] Pca, // global-indexed; JSON contains null where the movie is absent
        int[][] Nn,     // global-indexed; JSON contains null where the movie is absent
        List<object> Queries);

    /// <summary>
    /// PCA + exact neighbours + query rankings for one vector set. The PCA implementation is the
    /// shared <see cref="Pca"/> class — identical to the genre-discovery benchmark, so the 3-D
    /// picture and the benchmark metrics always agree.
    /// </summary>
    internal static VizDataset BuildDataset(int[] rows, float[][] x, int totalN,
        List<(string Text, float[] Vec, double QNorm)> queryVecs, CancellationToken ct)
    {
        var n = x.Length;
        var d = Models.EmbeddingConfig.Dimensions;
        // Norms are derived from the vectors actually supplied, so each dataset's cosine is
        // always consistent with its own vectors (never a borrowed norm from another set).
        var norms = x.Select(v => Math.Sqrt(v.Sum(f => (double)f * f))).ToArray();

        // ---- PCA (independent mean + basis + unit-cube fit per dataset) ----
        var mean = new double[d];
        foreach (var v in x) for (var j = 0; j < d; j++) mean[j] += v[j];
        for (var j = 0; j < d; j++) mean[j] /= n;
        var centred = new double[n][];
        for (var i = 0; i < n; i++)
        {
            centred[i] = new double[d];
            for (var j = 0; j < d; j++) centred[i][j] = x[i][j] - mean[j];
        }
        var basis = Pca.PrincipalComponents(centred, 3, ct);
        var coords = new double[n][];
        for (var i = 0; i < n; i++) coords[i] = Pca.Project(centred[i], basis);
        Pca.NormaliseToUnitCube(coords);

        // ---- Exact top-5 neighbours in this dataset's full space (self excluded) ----
        var nn = new int[n][];
        Parallel.For(0, n, new ParallelOptions { CancellationToken = ct }, li =>
        {
            var best = new PriorityQueue<int, double>(); // min-heap on similarity; keep 5 largest
            for (var lj = 0; lj < n; lj++)
            {
                if (lj == li) continue;
                var sim = Pca.Dot(x[li], x[lj]) / (norms[li] * norms[lj]);
                if (best.Count < 5) best.Enqueue(rows[lj], sim);
                else if (best.TryPeek(out _, out var worst) && sim > worst)
                {
                    best.Dequeue();
                    best.Enqueue(rows[lj], sim);
                }
            }
            nn[li] = best.UnorderedItems.OrderByDescending(p => p.Priority).Select(p => p.Element).ToArray();
        });

        // ---- Sample queries: rank against this dataset ----
        // A short query vector sits systematically away from document vectors (the "modality
        // gap"), and a 3-D PCA exaggerates that offset. So the marker is drawn at the centre of
        // its nearest matches: PCA is linear, so this is the projection of their mean vector.
        var queries = new List<object>();
        foreach (var (text, vec, qn) in queryVecs)
        {
            var ranked = Enumerable.Range(0, n)
                .Select(li => (li, dist: 1 - Pca.Dot(vec, x[li]) / (qn * norms[li])))
                .OrderBy(t => t.dist)
                .Take(8)
                .ToArray();
            var top = ranked.Select(t => new { i = rows[t.li], dist = Math.Round(t.dist, 4) }).ToArray();
            var p = new double[3];
            foreach (var t in ranked) for (var k = 0; k < 3; k++) p[k] += coords[t.li][k] / (double)ranked.Length;
            queries.Add(new { text, pos = p.Select(v => Math.Round(v, 4)).ToArray(), top });
        }

        // Global-indexed output (null where this dataset has no vector for the movie).
        var pcaOut = new double[totalN][];
        var nnOut = new int[totalN][];
        for (var li = 0; li < n; li++)
        {
            pcaOut[rows[li]] = coords[li].Select(v => Math.Round(v, 4)).ToArray();
            nnOut[rows[li]] = nn[li];
        }
        return new VizDataset(n, basis.ExplainedVariance.Select(v => Math.Round(v, 4)).ToArray(), pcaOut, nnOut, queries);
    }

    /// <summary>Reads the Experiment B cache (if present) and maps each exported row to its
    /// content-only vector; rows without a cached vector stay null.</summary>
    private float[]?[] LoadContentOnlyByRow(int[] movieIds)
    {
        var result = new float[]?[movieIds.Length];
        var dir = Path.Combine(
            Environment.GetEnvironmentVariable("MOVIEREC_EXPERIMENTS_DIR")
            ?? Path.Combine(Directory.GetCurrentDirectory(), "experiments", "genre-discovery"),
            "full");
        var entriesPath = Path.Combine(dir, "entries.jsonl");
        var vectorsPath = Path.Combine(dir, "vectors.f32");
        if (!File.Exists(entriesPath) || !File.Exists(vectorsPath))
        {
            log.LogWarning("No Experiment B cache in {Dir} — exporting the full-metadata dataset only.", dir);
            return result;
        }

        var d = Models.EmbeddingConfig.Dimensions;
        var ids = File.ReadLines(entriesPath)
            .Select(l => JsonDocument.Parse(l).RootElement.GetProperty("id").GetInt32()).ToArray();
        if (ids.Distinct().Count() != ids.Length)
            throw new InvalidOperationException("Experiment cache ledger contains duplicate movie ids — delete the cache folder and re-run `experiment-embed`.");
        var rowBytes = (long)d * sizeof(float);
        var bytes = File.ReadAllBytes(vectorsPath);
        if (bytes.Length < (long)ids.Length * rowBytes)
            throw new InvalidOperationException(
                $"Experiment cache is incomplete: vectors.f32 holds {bytes.Length / rowBytes} of {ids.Length} ledgered vectors — re-run `experiment-embed` to finish it.");
        if (bytes.Length > (long)ids.Length * rowBytes)
            log.LogWarning("Experiment cache blob is longer than the ledger ({Extra} trailing bytes) — the excess is ignored.",
                bytes.Length - (long)ids.Length * rowBytes);

        var rowOf = movieIds.Select((id, i) => (id, i)).ToDictionary(p => p.id, p => p.i);
        var skipped = 0;
        for (var r = 0; r < ids.Length; r++)
        {
            if (!rowOf.TryGetValue(ids[r], out var row)) { skipped++; continue; }
            var vec = new float[d];
            double norm = 0;
            for (var j = 0; j < d; j++)
            {
                vec[j] = BinaryPrimitives.ReadSingleLittleEndian(bytes.AsSpan((int)(r * rowBytes) + j * sizeof(float), sizeof(float)));
                if (!float.IsFinite(vec[j]))
                    throw new InvalidOperationException($"Experiment cache has a non-finite value in vector {r} (movie {ids[r]}) — re-run `experiment-embed`.");
                norm += (double)vec[j] * vec[j];
            }
            if (norm <= 0)
                throw new InvalidOperationException($"Experiment cache has a zero-norm vector for movie {ids[r]} — re-run `experiment-embed`.");
            result[row] = vec;
        }
        if (skipped > 0)
            log.LogWarning("{Skipped} cached titles are not in this export (min-votes filter?) — skipped.", skipped);
        return result;
    }
}
