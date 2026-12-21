using System.Buffers.Binary;
using System.Diagnostics;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.Logging;
using MovieRecommender.Data;
using MovieRecommender.Models;

namespace MovieRecommender.Services;

/// <summary>
/// Phase 4 experiment — "Can Qwen3 discover genres without being told what they are?"
///
/// Experiment A (the baseline) is the production embedding: title + year + genres +
/// user tags + overview (see <see cref="EmbedService.BuildDocumentText"/>).
/// Experiment B deliberately withholds every piece of structured metadata and embeds
/// *content only*:
///
///     B:  "&lt;Title&gt;. &lt;Overview, verbatim&gt;"
///
/// Genre names, user tags, release year, ratings and category identifiers are excluded.
/// Words that happen to occur naturally inside a plot summary are kept — stripping
/// them would be editing the data, not testing the model. Genre labels are used only
/// later, for evaluation; they never influence what the model sees here.
///
/// Data protection: this service NEVER touches SQL Server and never writes a
/// migration. Vectors go to a local append-only cache under experiments/
/// genre-discovery/&lt;pilot|full&gt;/ (gitignored):
///
///   manifest.json  metadata: model, dims, input spec, sample, timings, norms
///   entries.jsonl  one {"id","text","norm"} per line — also the resume ledger
///   vectors.f32    little-endian float32[n × 1998]; row k = ledger line k
///
/// Resume: the ledger's line count decides how many rows are already cached. The
/// vectors blob is appended *before* its ledger line, so a crash can only leave the
/// blob longer than the ledger — which resume truncates (self-healing).
/// </summary>
public sealed class GenreDiscoveryService(
    MovieDbContext db,
    IEmbeddingGenerator<string, Embedding<float>> embedder,
    ILogger<GenreDiscoveryService> log)
{
    // Same options as the production pipeline: qwen3-embedding:8b, MRL-truncated to
    // 1998 dims (Ollama truncates and re-normalises). Deliberately identical to
    // EmbedService.Options so A and B differ only in input text.
    private static readonly EmbeddingGenerationOptions Options = new()
    {
        Dimensions = EmbeddingConfig.Dimensions,
    };

    private const int PilotSize = 200;
    private const int Seed = 42;

    private static string CacheRoot =>
        Environment.GetEnvironmentVariable("MOVIEREC_EXPERIMENTS_DIR")
        ?? Path.Combine(Directory.GetCurrentDirectory(), "experiments", "genre-discovery");

    /// <summary>The exact text Experiment B shows the model: content only, nothing structured.</summary>
    public static string BuildContentOnlyText(Movie m) => $"{m.Title}. {m.Overview}";

    public async Task RunAsync(bool pilot, int batchSize, CancellationToken ct)
    {
        var dir = Path.Combine(CacheRoot, pilot ? "pilot" : "full");
        Directory.CreateDirectory(dir);
        var entriesPath = Path.Combine(dir, "entries.jsonl");
        var vectorsPath = Path.Combine(dir, "vectors.f32");
        var manifestPath = Path.Combine(dir, "manifest.json");

        // Eligible = movies with a non-empty plot overview (title-only input would be
        // degenerate). Read-only access to SQL Server; nothing is written back.
        var eligible = await db.Movies
            .Where(m => m.Overview != null && m.Overview != "")
            .OrderBy(m => m.MovieId)
            .ToListAsync(ct);
        if (eligible.Count == 0) { log.LogError("No movies with an overview — run `enrich` first."); return; }

        var sample = pilot ? SelectStratified(eligible, PilotSize) : eligible;
        log.LogInformation("Experiment B (content-only): {Mode} — {Total} movies eligible, sample {N}",
            pilot ? "pilot" : "full", eligible.Count, sample.Count);

        // ---- Resume state ------------------------------------------------------------------
        var (done, norms) = ReadLedger(entriesPath); // norms come from the ledger, so a
        TruncateBlobToLedger(vectorsPath, done.Count, EmbeddingConfig.Dimensions, log); // resumed run still reports them
        var pending = sample.Where(m => !done.Contains(m.MovieId)).ToList();
        log.LogInformation("{Done} already cached, {Pending} pending", done.Count, pending.Count);

        // Sanity-check the composed inputs once: titles must carry no "(YYYY)" suffix
        // and the text must not contain the structured markers BuildDocumentText uses.
        foreach (var m in sample.Take(2))
        {
            var text = BuildContentOnlyText(m);
            if (System.Text.RegularExpressions.Regex.IsMatch(m.Title, @"\(\d{4}\)\s*$"))
                log.LogError("Title of movie {Id} still carries a year suffix: {Title}", m.MovieId, m.Title);
            if (text.Contains("Genres:") || text.Contains("Tags:"))
                log.LogError("Composed text for movie {Id} contains structured markers", m.MovieId);
            log.LogInformation("  input[{Id}]: {Text}", m.MovieId,
                text.Length > 150 ? text[..150] + "…" : text);
        }

        // ---- Embed in resumable batches -----------------------------------------------------
        var d = EmbeddingConfig.Dimensions;
        var rowBytes = d * sizeof(float);
        var sw = Stopwatch.StartNew();
        var textBytes = 0L;
        using var vectors = new FileStream(vectorsPath, FileMode.Append, FileAccess.Write, FileShare.Read);
        await using var entries = new StreamWriter(entriesPath, append: true);
        var processed = 0;
        foreach (var batch in pending.Chunk(batchSize))
        {
            var texts = batch.Select(BuildContentOnlyText).ToList();
            textBytes += texts.Sum(t => (long)System.Text.Encoding.UTF8.GetByteCount(t));

            // One HTTP call to Ollama per batch — identical generator/options to production.
            var embeddings = await embedder.GenerateAsync(texts, Options, cancellationToken: ct);

            var buf = new byte[batch.Length * rowBytes];
            var off = 0;
            for (var bi = 0; bi < batch.Length; bi++)
            {
                var movie = batch[bi];
                var text = texts[bi];
                var vec = embeddings[bi].Vector; // ReadOnlyMemory<float>
                if (vec.Length != d)
                    throw new InvalidOperationException($"Model returned {vec.Length} dims, expected {d}.");
                // L2 norm — Ollama re-normalises after MRL truncation, so this should be ≈ 1.
                double norm = 0;
                foreach (var f in vec.Span) norm += (double)f * f;
                norm = Math.Sqrt(norm);
                norms.Add(norm);
                for (var j = 0; j < d; j++)
                    BinaryPrimitives.WriteSingleLittleEndian(buf.AsSpan(off + j * 4, 4), vec.Span[j]);
                off += rowBytes;
                // Ledger line written after the blob row exists (see class comment).
                await entries.WriteLineAsync(JsonSerializer.Serialize(
                    new { id = movie.MovieId, text, norm = Math.Round(norm, 6) }));
            }
            await vectors.WriteAsync(buf, ct);
            await vectors.FlushAsync(ct);
            await entries.FlushAsync(ct);

            processed += batch.Length;
            log.LogInformation("  {Done}/{Total} embedded", done.Count + processed, sample.Count);
        }
        sw.Stop();

        // ---- Manifest + report ----------------------------------------------------------------
        if (processed == 0)
        {
            log.LogInformation("Nothing to do — {N} vectors already cached (findings in manifest.json).", norms.Count);
            return;
        }

        var avgText = (double)textBytes / processed;
        var perMovie = rowBytes + avgText + 40; // vector + ledger line + JSON overhead
        var rate = processed / sw.Elapsed.TotalSeconds;
        var manifest = new Dictionary<string, object?>
        {
            ["experiment"] = "B-content-only",
            ["inputSpec"] = "Title + \". \" + Overview (verbatim; no genres/tags/year/ratings)",
            ["model"] = EmbeddingConfig.ModelName,
            ["dimensions"] = d,
            ["mode"] = pilot ? "pilot" : "full",
            ["seed"] = Seed,
            ["sampleSize"] = sample.Count,
            ["eligibleCount"] = eligible.Count,
            ["cachedCount"] = done.Count + processed,
            ["normMin"] = norms.Count > 0 ? Math.Round(norms.Min(), 6) : null,
            ["normMax"] = norms.Count > 0 ? Math.Round(norms.Max(), 6) : null,
            ["normMean"] = norms.Count > 0 ? Math.Round(norms.Average(), 6) : null,
            ["elapsedSeconds"] = Math.Round(sw.Elapsed.TotalSeconds, 1),
            ["docsPerSecond"] = Math.Round(rate, 2),
            ["completedAt"] = DateTime.UtcNow,
        };
        await File.WriteAllTextAsync(manifestPath,
            JsonSerializer.Serialize(manifest, new JsonSerializerOptions { WriteIndented = true }), ct);

        log.LogInformation("Done: {New} new vectors in {Time:F0}s ({Rate:F1} docs/s). Cached norms min/max/mean: {Min}/{Max}/{Mean}.",
            processed, sw.Elapsed.TotalSeconds, rate, norms.Min(), norms.Max(), norms.Average());
        if (pilot)
        {
            var remaining = eligible.Count - sample.Count;
            log.LogInformation("Pilot findings — full-run estimate: {Remaining} more movies ≈ {Eta:F0} min, ≈ {MB:F0} MB total cache.",
                remaining, remaining / rate / 60, eligible.Count * perMovie / 1e6);
        }
    }

    /// <summary>MovieIds + norms already present in the ledger (empty if no cache yet).</summary>
    private static (HashSet<int> Done, List<double> Norms) ReadLedger(string entriesPath)
    {
        var done = new HashSet<int>();
        var norms = new List<double>();
        if (!File.Exists(entriesPath)) return (done, norms);
        foreach (var line in File.ReadLines(entriesPath))
        {
            if (line.Length == 0) continue;
            using var doc = JsonDocument.Parse(line);
            done.Add(doc.RootElement.GetProperty("id").GetInt32());
            if (doc.RootElement.TryGetProperty("norm", out var nv) && nv.ValueKind == JsonValueKind.Number)
                norms.Add(nv.GetDouble());
        }
        return (done, norms);
    }

    /// <summary>
    /// Self-healing: if the blob is longer than the ledger (crash between the two
    /// writes), cut it back to the ledger's row count so row k still = line k.
    /// </summary>
    private static void TruncateBlobToLedger(string vectorsPath, int ledgerRows, int dims, ILogger log)
    {
        if (!File.Exists(vectorsPath)) return;
        var expected = (long)ledgerRows * dims * sizeof(float);
        var actual = new FileInfo(vectorsPath).Length;
        if (actual == expected) return;
        if (actual > expected)
        {
            using var fs = new FileStream(vectorsPath, FileMode.Open, FileAccess.Write);
            fs.SetLength(expected);
            log.LogWarning("Truncated vectors.f32 from {Actual} to {Expected} bytes to match the ledger.", actual, expected);
        }
        else
        {
            log.LogError("vectors.f32 ({Actual} bytes) is shorter than the ledger ({Rows} rows) — delete the cache folder and re-run.", actual, ledgerRows);
        }
    }

    /// <summary>
    /// Deterministic proportional stratification by first genre (seeded): the pilot sees
    /// every genre in roughly its true proportion. Largest-remainder rounding keeps the
    /// total exact; within a genre the order is a seeded shuffle, then ids are sorted.
    /// </summary>
    private static List<Movie> SelectStratified(List<Movie> eligible, int target)
    {
        if (target >= eligible.Count) return eligible;
        var rng = new Random(Seed);
        var pools = eligible
            .GroupBy(m => m.Genres.Split('|')[0])
            .ToDictionary(g => g.Key, g => g.OrderBy(_ => rng.Next()).ToList());

        var result = new List<Movie>(target);
        foreach (var (genre, movies) in pools)
        {
            var quota = (int)Math.Floor((double)target * movies.Count / eligible.Count);
            result.AddRange(movies.Take(Math.Min(quota, movies.Count)));
        }
        // Top-up by largest fractional remainder so the sample size is exactly target.
        foreach (var (genre, movies) in pools.OrderByDescending(p =>
                     (double)target * p.Value.Count / eligible.Count - Math.Floor((double)target * p.Value.Count / eligible.Count)))
        {
            if (result.Count >= target) break;
            var have = result.Count(m => m.Genres.Split('|')[0] == genre);
            for (var k = have; k < movies.Count && result.Count < target; k++) result.Add(movies[k]);
        }
        result.Sort((a, b) => a.MovieId.CompareTo(b.MovieId));
        return result;
    }
}