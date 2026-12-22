// Read-only research tool: does the Action genre (and other large genres) really
// contain two clusters in the content-only embedding space, or is that a 3-D
// projection artefact? BCL only — reads movies.json, the Experiment-B vector
// cache (entries.jsonl + vectors.f32) and the sqlcmd metadata dump (meta.tsv).
// Stages: load | sweep | deep (appended below as the work progresses).

using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;

const string Repo = "/Users/przemek/programming/movie-recommender";
const string MoviesJson = Repo + "/docs/data/movies.json";
const string CacheDir = Repo + "/experiments/genre-discovery/full";
const string MetaTsv = "../meta.tsv";
const int Dims = 1998;
const int MinGenreN = 400;

var stage = args.Length > 0 ? args[0] : "load";

// ---------- 1. movies.json ----------
var doc = JsonDocument.Parse(File.ReadAllText(MoviesJson));
var root = doc.RootElement;
int nMovies = root.GetProperty("count").GetInt32();
var idToIdx = new Dictionary<int, int>(nMovies);
var idxToId = new int[nMovies];
var titles = new string[nMovies];
var years = new int[nMovies];        // 0 = unknown
var genresAll = new string[nMovies]; // pipe-separated, verbatim
var primGen = new string[nMovies];
var ratings = new double[nMovies];
var rCounts = new int[nMovies];
var medTypes = new string[nMovies];
var sources = new string[nMovies];
float[]?[] pca3 = new float[nMovies][];  // contentOnly 3-D coords; null = absent
var pcaEv = new double[3];

int i0 = 0;
foreach (var m in root.GetProperty("movies").EnumerateArray())
{
    int id = m.GetProperty("id").GetInt32();
    idToIdx[id] = i0;
    idxToId[i0] = id;
    titles[i0] = m.GetProperty("t").GetString()!;
    years[i0] = m.TryGetProperty("y", out var y) && y.ValueKind == JsonValueKind.Number ? y.GetInt32() : 0;
    genresAll[i0] = m.GetProperty("g").GetString()!;
    primGen[i0] = genresAll[i0].Split('|')[0];
    ratings[i0] = m.TryGetProperty("r", out var r) && r.ValueKind == JsonValueKind.Number ? r.GetDouble() : 0;
    rCounts[i0] = m.TryGetProperty("n", out var nc) && nc.ValueKind == JsonValueKind.Number ? nc.GetInt32() : 0;
    medTypes[i0] = m.GetProperty("ty").GetString()!;
    sources[i0] = m.GetProperty("s").GetString()!;
    i0++;
}
{
    int i = 0;
    foreach (var p in root.GetProperty("datasets").GetProperty("contentOnly").GetProperty("pca").EnumerateArray())
    {
        if (p.ValueKind == JsonValueKind.Array)
            pca3[i] = new[] { (float)p[0].GetDouble(), (float)p[1].GetDouble(), (float)p[2].GetDouble() };
        i++;
    }
    int j = 0;
    foreach (var e in root.GetProperty("datasets").GetProperty("contentOnly").GetProperty("explainedVariance").EnumerateArray())
        pcaEv[j++] = e.GetDouble();
}
int nContent = pca3.Count(p => p != null);

// ---------- 2. Experiment-B cache ----------
var ledgerIds = new List<int>();
foreach (var line in File.ReadLines(CacheDir + "/entries.jsonl"))
{
    if (line.Length > 0) ledgerIds.Add(JsonDocument.Parse(line).RootElement.GetProperty("id").GetInt32());
}
var vecBytes = File.ReadAllBytes(CacheDir + "/vectors.f32");
int rowBytes = Dims * 4;
if (vecBytes.Length != (long)ledgerIds.Count * rowBytes)
    throw new InvalidOperationException($"blob {vecBytes.Length} bytes != ledger {ledgerIds.Count} x {rowBytes}");
var cacheVec = new float[ledgerIds.Count][];
var cacheIdx = new Dictionary<int, int>(ledgerIds.Count);
for (int r = 0; r < ledgerIds.Count; r++)
{
    cacheIdx[ledgerIds[r]] = r;
    var v = new float[Dims];
    Buffer.BlockCopy(vecBytes, r * rowBytes, v, 0, rowBytes);
    cacheVec[r] = v;
}

// ---------- 3. meta.tsv (full overviews; remaining fields cross-checked vs json) ----------
var overviewOf = new Dictionary<int, string>();
foreach (var line in File.ReadLines(MetaTsv))
{
    if (line.Length == 0) continue;
    var f = line.Split('|');
    if (f.Length != 10) throw new InvalidOperationException($"meta row {f.Length} fields: {line[..Math.Min(80, line.Length)]}");
    overviewOf[int.Parse(f[0])] = f[9];
}

// ---------- 4. integrity ----------
var contentIds = new HashSet<int>();
for (int i = 0; i < nMovies; i++) if (pca3[i] != null) contentIds.Add(idxToId[i]);
var cacheIdSet = new HashSet<int>(cacheIdx.Keys);
int missingFromCache = contentIds.Count(id => !cacheIdSet.Contains(id));
int unexpectedInCache = cacheIdSet.Count(id => !contentIds.Contains(id));
double normMin = double.MaxValue, normMax = double.MinValue;
foreach (var v in cacheVec)
{
    double s = 0;
    foreach (var x in v) s += (double)x * x;
    s = Math.Sqrt(s);
    normMin = Math.Min(normMin, s);
    normMax = Math.Max(normMax, s);
}
int missingOverviews = contentIds.Count(id => !overviewOf.ContainsKey(id));

Console.WriteLine($"stage={stage}");
Console.WriteLine($"movies={nMovies} contentOnly={nContent} cache={ledgerIds.Count}");
Console.WriteLine($"content ids missing from cache: {missingFromCache}");
Console.WriteLine($"cache ids outside contentOnly: {unexpectedInCache}");
Console.WriteLine($"content ids missing overview: {missingOverviews}");
Console.WriteLine($"cache norms min/max: {normMin:F6} / {normMax:F6}");
Console.WriteLine($"contentOnly PCA explained variance: {string.Join(", ", pcaEv.Select(e => e.ToString("F4")))} (sum {pcaEv.Sum():F4})");

// ---------- clustering helpers ----------
// Squared-Euclidean distance matrix (parallel over rows; exact on stored floats).
float[,] BuildDistances(float[][] xs)
{
    int n = xs.Length;
    var D = new float[n, n];
    Parallel.For(0, n, i =>
    {
        var a = xs[i];
        for (int j = i + 1; j < n; j++)
        {
            var b = xs[j];
            double s = 0;
            for (int t = 0; t < a.Length; t++) { double d = a[t] - b[t]; s += d * d; }
            D[i, j] = D[j, i] = (float)s;
        }
    });
    return D;
}

// K-medoids on a precomputed squared-distance matrix: assignment and medoid
// updates are pure D lookups, so the 1998-d sweep stays exact and fast.
// Deterministic for a given seed; empty clusters keep their previous medoid.
(int[] Labels, double Cost) KMedoids(int n, float[,] D, int k, int seed, int maxIter = 40)
{
    var rng = new Random(seed);
    var medoids = new int[k];
    var used = new HashSet<int>();
    for (int c = 0; c < k; c++) { int m; do { m = rng.Next(n); } while (!used.Add(m)); medoids[c] = m; }
    var labels = new int[n];
    for (int iter = 0; iter < maxIter; iter++)
    {
        for (int i = 0; i < n; i++)
        {
            int best = 0; double bd = D[i, medoids[0]];
            for (int c = 1; c < k; c++) { double d = D[i, medoids[c]]; if (d < bd) { bd = d; best = c; } }
            labels[i] = best;
        }
        var members = new List<int>[k];
        for (int c = 0; c < k; c++) members[c] = new List<int>();
        for (int i = 0; i < n; i++) members[labels[i]].Add(i);
        var newMed = new int[k];
        for (int c = 0; c < k; c++)
        {
            if (members[c].Count == 0) { newMed[c] = medoids[c]; continue; }
            int bestM = members[c][0]; double bestS = double.MaxValue;
            foreach (int cand in members[c])
            {
                double s = 0;
                foreach (int m2 in members[c]) s += D[cand, m2];
                if (s < bestS) { bestS = s; bestM = cand; }
            }
            newMed[c] = bestM;
        }
        bool stable = true;
        for (int c = 0; c < k; c++) if (newMed[c] != medoids[c]) { stable = false; break; }
        Array.Copy(newMed, medoids, k);
        if (stable) break;
    }
    for (int i = 0; i < n; i++)
    {
        int best = 0; double bd = D[i, medoids[0]];
        for (int c = 1; c < k; c++) { double d = D[i, medoids[c]]; if (d < bd) { bd = d; best = c; } }
        labels[i] = best;
    }
    double total = 0;
    for (int i = 0; i < n; i++) total += D[i, medoids[labels[i]]];
    return (labels, total);
}

// Mean silhouette over the points, from a squared-distance matrix.
// Pair-scan form: one O(n^2) pass per partition accumulates per-cluster mean
// distances for every point (the mean-D cache was only valid for members of
// its own cluster, which silently zeroed b(i) for everyone else).
double Silhouette(int n, float[,] D, int[] labels)
{
    int k = 0;
    foreach (var l in labels) if (l + 1 > k) k = l + 1;
    var sizes = new int[k];
    foreach (var l in labels) sizes[l]++;
    var sumD = new double[k];
    var cnt = new int[k];
    double sum = 0;
    for (int i = 0; i < n; i++)
    {
        if (sizes[labels[i]] <= 1) continue; // singleton: contribute 0
        Array.Clear(sumD, 0, k);
        Array.Clear(cnt, 0, k);
        for (int j = 0; j < n; j++)
        {
            if (j == i) continue;
            int cj = labels[j];
            sumD[cj] += Math.Sqrt(D[i, j]);
            cnt[cj]++;
        }
        double a = sumD[labels[i]] / cnt[labels[i]];
        double b = double.MaxValue;
        for (int c = 0; c < k; c++)
            if (c != labels[i] && cnt[c] > 0) b = Math.Min(b, sumD[c] / cnt[c]);
        sum += (b - a) / Math.Max(a, b);
    }
    return sum / n;
}

// Adjusted Rand index between two label vectors.
double ARI(int[] a, int[] b)
{
    int n = a.Length;
    var cont = new Dictionary<(int, int), int>();
    for (int i = 0; i < n; i++) { var key = (a[i], b[i]); cont[key] = cont.GetValueOrDefault(key) + 1; }
    long sumCells = 0;
    var rowS = new Dictionary<int, int>();
    var colS = new Dictionary<int, int>();
    foreach (var (key, v) in cont)
    {
        sumCells += (long)v * (v - 1) / 2;
        rowS[key.Item1] = rowS.GetValueOrDefault(key.Item1) + v;
        colS[key.Item2] = colS.GetValueOrDefault(key.Item2) + v;
    }
    long sumRows = 0, sumCols = 0;
    foreach (var v in rowS.Values) sumRows += (long)v * (v - 1) / 2;
    foreach (var v in colS.Values) sumCols += (long)v * (v - 1) / 2;
    long totalPairs = (long)n * (n - 1) / 2;
    double expected = sumRows * (double)sumCols / totalPairs;
    double maxIndex = (sumRows + sumCols) / 2.0;
    if (Math.Abs(maxIndex - expected) < 1e-9) return 1.0;
    return (sumCells - expected) / (maxIndex - expected);
}

// Random labelling preserving cluster sizes (null baseline for silhouette/NN stats).
int[] RandomBalanced(int n, int[] sizes, int seed)
{
    var rng = new Random(seed);
    var labels = new int[n];
    int pos = 0;
    for (int c = 0; c < sizes.Length; c++)
        for (int t = 0; t < sizes[c]; t++) labels[pos++] = c;
    for (int i = n - 1; i > 0; i--) { int j = rng.Next(i + 1); (labels[i], labels[j]) = (labels[j], labels[i]); }
    return labels;
}

// ---------- stage: sweep ----------
// For every primary genre with n >= MinGenreN in the contentOnly dataset:
// k-medoids sweep k=2..6 (10 seeded restarts) in the 3-D PCA space and in the
// full 1998-d space; silhouette per k + random-label null; k=2 partition saved.
void RunSweep()
{
    var genreIdx = new Dictionary<string, List<int>>();
    for (int i = 0; i < nMovies; i++)
    {
        if (pca3[i] == null) continue;
        if (!genreIdx.TryGetValue(primGen[i], out var list)) genreIdx[primGen[i]] = list = new List<int>();
        list.Add(i);
    }
    var genres = genreIdx.Where(kv => kv.Value.Count >= MinGenreN)
                         .OrderByDescending(kv => kv.Value.Count)
                         .Select(kv => kv.Key).ToList();
    var results = new List<Dictionary<string, object>>();
    var allPartitions = new Dictionary<string, Dictionary<string, int[]>>();

    foreach (var g in genres)
    {
        var members = genreIdx[g];
        int n = members.Count;
        var xs = new float[n][];
        var X3 = new float[n][];
        for (int l = 0; l < n; l++)
        {
            xs[l] = cacheVec[cacheIdx[idxToId[members[l]]]];
            X3[l] = pca3[members[l]]!;
        }
        var D3 = BuildDistances(X3);
        var Df = BuildDistances(xs);

        var entry = new Dictionary<string, object> { ["genre"] = g, ["n"] = n };
        var parts = new Dictionary<string, int[]>();
        foreach (var (space, D, spaceXs) in new[] { ("pca3", D3, X3), ("full1998", Df, xs) })
        {
            var sils = new Dictionary<string, double>();
            int bestK = -1; double bestSil = double.NegativeInfinity;
            int[] bestLabelsOfBestK = Array.Empty<int>();
            int[] labels2 = Array.Empty<int>(); double sil2 = double.NaN;
            for (int k = 2; k <= 6; k++)
            {
                double topSil = double.NegativeInfinity;
                int[] topLabels = Array.Empty<int>();
                for (int r = 0; r < 10; r++)
                {
                    var (lab, _) = KMedoids(n, D, k, 42 + r * 1000 + k);
                    double s = Silhouette(n, D, lab);
                    if (s > topSil) { topSil = s; topLabels = lab; }
                    if (k == 2 && (double.IsNaN(sil2) || s > sil2)) { sil2 = s; labels2 = lab; }
                }
                sils[k.ToString()] = Math.Round(topSil, 4);
                if (topSil > bestSil) { bestSil = topSil; bestK = k; bestLabelsOfBestK = topLabels; }
            }
            // null baseline: 5 random label vectors with the best-k cluster sizes
            var sizes = new int[bestK];
            foreach (var l in bestLabelsOfBestK) sizes[l]++;
            double nullSum = 0;
            for (int r = 0; r < 5; r++) nullSum += Silhouette(n, D, RandomBalanced(n, sizes, 777 + r));
            // k=2 separation ratio: centroid distance / mean within-cluster radius
            double sepRatio = double.NaN;
            if (!double.IsNaN(sil2))
            {
                var centroids = new float[2][];
                for (int c = 0; c < 2; c++)
                {
                    var acc = new double[spaceXs[0].Length];
                    int cnt = 0;
                    for (int i = 0; i < n; i++) if (labels2[i] == c) { cnt++; for (int t = 0; t < acc.Length; t++) acc[t] += spaceXs[i][t]; }
                    centroids[c] = acc.Select(a => (float)(a / cnt)).ToArray();
                }
                double cdist = 0;
                for (int t = 0; t < centroids[0].Length; t++) { double d = centroids[0][t] - centroids[1][t]; cdist += d * d; }
                cdist = Math.Sqrt(cdist);
                double within = 0;
                for (int i = 0; i < n; i++)
                {
                    double s = 0;
                    var ce = centroids[labels2[i]];
                    for (int t = 0; t < ce.Length; t++) { double d = xs[i][t] - ce[t]; s += d * d; }
                    within += Math.Sqrt(s);
                }
                within /= n;
                sepRatio = Math.Round(cdist / within, 4);
            }
            entry[space] = new Dictionary<string, object>
            {
                ["bestK"] = bestK,
                ["bestSilhouette"] = Math.Round(bestSil, 4),
                ["silhouetteByK"] = sils,
                ["nullSilhouetteMean"] = Math.Round(nullSum / 5, 4),
                ["sepRatioK2"] = sepRatio,
            };
            parts[space + "K2"] = labels2;
            parts[space + "BestK"] = bestLabelsOfBestK;
        }
        // composition of the genre (source / media type) — context for confounding
        var srcC = new Dictionary<string, int>();
        var tyC = new Dictionary<string, int>();
        foreach (var i in members)
        {
            srcC[sources[i]] = srcC.GetValueOrDefault(sources[i]) + 1;
            tyC[medTypes[i]] = tyC.GetValueOrDefault(medTypes[i]) + 1;
        }
        entry["sources"] = srcC;
        entry["mediaTypes"] = tyC;
        entry["ariK2Cross"] = Math.Round(ARI(parts["pca3K2"], parts["full1998K2"]), 4);
        results.Add(entry);
        allPartitions[g] = parts;
        var ariK2 = entry["ariK2Cross"];
        Console.WriteLine($"  {g,-12} n={n,5}  ARI(3D k2 vs full k2) = {ariK2}");
    }

    var opt = new JsonSerializerOptions { WriteIndented = true };
    File.WriteAllText("findings-sweep.json", JsonSerializer.Serialize(new
    {
        pcaExplainedVariance = pcaEv,
        pcaExplainedVarianceSum = pcaEv.Sum(),
        genres = results,
    }, opt));
    // partitions for the deep stage (labels only; deterministic seeds make them reproducible)
    File.WriteAllText("partitions.json", JsonSerializer.Serialize(allPartitions, opt));
    Console.WriteLine("wrote findings-sweep.json + partitions.json");
}

// ---------- stage: deep (Action) ----------
// Reproduce the Action k=2 partitions, evaluate them across spaces, test the
// neighbourhood graph, and correlate cluster membership with source, media
// type, decade, overview length, secondary genres and popularity.
void RunDeep()
{
    var members = new List<int>();
    for (int i = 0; i < nMovies; i++)
        if (pca3[i] != null && primGen[i] == "Action") members.Add(i);
    int n = members.Count;
    var xs = new float[n][];
    var X3 = new float[n][];
    for (int l = 0; l < n; l++)
    {
        xs[l] = cacheVec[cacheIdx[idxToId[members[l]]]];
        X3[l] = pca3[members[l]]!;
    }
    var D3 = BuildDistances(X3);
    var Df = BuildDistances(xs);

    // Recompute the k=2 best-silhouette partitions exactly as the sweep did,
    // and verify they match the persisted partitions.json.
    int[] BestK2(float[,] D)
    {
        int[] best = Array.Empty<int>(); double bestSil = double.NegativeInfinity;
        for (int r = 0; r < 10; r++)
        {
            var (lab, _) = KMedoids(n, D, 2, 42 + r * 1000 + 2);
            double s = Silhouette(n, D, lab);
            if (s > bestSil) { bestSil = s; best = lab; }
        }
        return best;
    }
    var P3 = BestK2(D3);
    var Pf2 = BestK2(Df);
    var partDoc = JsonDocument.Parse(File.ReadAllText("partitions.json"));
    var act = partDoc.RootElement.GetProperty("Action");
    int[] FromJson(string key)
    {
        var arr = act.GetProperty(key).EnumerateArray().Select(e => e.GetInt32()).ToArray();
        return arr;
    }
    bool p3Match = P3.SequenceEqual(FromJson("pca3K2"));
    bool pfMatch = Pf2.SequenceEqual(FromJson("full1998K2"));
    Console.WriteLine($"Action n={n}; partitions reproduced: 3D={p3Match} full={pfMatch}");
    if (!p3Match || !pfMatch) throw new InvalidOperationException("partition mismatch — sweep/deep seeds disagree");

    // Cross-space evaluation of each partition
    var cross = new Dictionary<string, double>
    {
        ["sil3D_of_P3D"] = Math.Round(Silhouette(n, D3, P3), 4),
        ["silFull_of_P3D"] = Math.Round(Silhouette(n, Df, P3), 4),
        ["sil3D_of_PFull"] = Math.Round(Silhouette(n, D3, Pf2), 4),
        ["silFull_of_PFull"] = Math.Round(Silhouette(n, Df, Pf2), 4),
        ["ari_P3D_PFull"] = Math.Round(ARI(P3, Pf2), 4),
    };

    // Neighbourhood graph inside the genre: fraction of the 10 nearest
    // full-space (resp. 3-D) neighbours that share the point's cluster label.
    int[,] NnList(float[,] D, int q)
    {
        var nn = new int[n, q];
        for (int i = 0; i < n; i++)
        {
            var cand = new List<(double d, int j)>();
            for (int j = 0; j < n; j++) if (j != i) cand.Add((D[i, j], j));
            cand.Sort((a, b) => a.d.CompareTo(b.d));
            for (int t = 0; t < q; t++) nn[i, t] = cand[t].j;
        }
        return nn;
    }
    double IntraFrac(int[] labels, int[,] nn, int q)
    {
        long same = 0, total = 0;
        for (int i = 0; i < n; i++)
            for (int t = 0; t < q; t++) { total++; if (labels[i] == labels[nn[i, t]]) same++; }
        return (double)same / total;
    }
    var nnF = NnList(Df, 10);
    var nn3 = NnList(D3, 10);
    var sizesF = new int[2]; foreach (var l in Pf2) sizesF[l]++;
    double nullMean = 0, nullMin = double.MaxValue, nullMax = double.MinValue;
    for (int r = 0; r < 20; r++)
    {
        double f = IntraFrac(RandomBalanced(n, sizesF, 9000 + r), nnF, 10);
        nullMean += f;
        nullMin = Math.Min(nullMin, f);
        nullMax = Math.Max(nullMax, f);
    }
    nullMean /= 20;
    var nnStats = new Dictionary<string, object>
    {
        ["intraFracFull_PFull"] = Math.Round(IntraFrac(Pf2, nnF, 10), 4),
        ["intraFracFull_P3D"] = Math.Round(IntraFrac(P3, nnF, 10), 4),
        ["intraFrac3D_P3D"] = Math.Round(IntraFrac(P3, nn3, 10), 4),
        ["intraFrac3D_PFull"] = Math.Round(IntraFrac(Pf2, nn3, 10), 4),
        ["nullMean"] = Math.Round(nullMean, 4),
        ["nullMin"] = Math.Round(nullMin, 4),
        ["nullMax"] = Math.Round(nullMax, 4),
    };

    // Attribute statistics per cluster
    double Median(List<int> v) { var c = v.ToArray(); Array.Sort(c); return c.Length % 2 == 1 ? c[c.Length / 2] : (c[c.Length / 2 - 1] + c[c.Length / 2]) / 2.0; }
    double Phi(int a, int b, int c, int d)
    {
        double num = (double)a * d - (double)b * c;
        double den = Math.Sqrt((double)(a + b) * (c + d) * (a + c) * (b + d));
        return den == 0 ? double.NaN : num / den;
    }
    Dictionary<string, object> ClusterAttrs(int[] labels, string name)
    {
        var outd = new Dictionary<string, object> { ["partition"] = name };
        var sizes = new int[2]; foreach (var l in labels) sizes[l]++;
        outd["sizes"] = sizes;
        // source & media type (global-index lookups via members[i])
        var srcTab = new int[2, 2]; var tyTab = new int[2, 2];
        for (int i = 0; i < n; i++)
        {
            int gi = members[i];
            int s = sources[gi] == "movielens" ? 0 : 1;
            int t = medTypes[gi] == "movie" ? 0 : 1;
            srcTab[labels[i], s]++;
            tyTab[labels[i], t]++;
        }
        outd["sourceTable"] = new[] { srcTab[0, 0], srcTab[0, 1], srcTab[1, 0], srcTab[1, 1] };
        outd["sourcePhi"] = Math.Round(Phi(srcTab[0, 0], srcTab[0, 1], srcTab[1, 0], srcTab[1, 1]), 4);
        outd["typeTable"] = new[] { tyTab[0, 0], tyTab[0, 1], tyTab[1, 0], tyTab[1, 1] };
        outd["typePhi"] = Math.Round(Phi(tyTab[0, 0], tyTab[0, 1], tyTab[1, 0], tyTab[1, 1]), 4);
        // year / decade
        for (int c = 0; c < 2; c++)
        {
            var yrs = new List<int>();
            var decades = new Dictionary<int, int>();
            var ovlens = new List<int>();
            var rcsMl = new List<int>(); var rcsTm = new List<int>();
            var rats = new List<double>();
            int multiGenre = 0;
            var secGenres = new Dictionary<string, int>();
            for (int i = 0; i < n; i++)
            {
                if (labels[i] != c) continue;
                int gi = members[i];
                if (years[gi] > 0) { yrs.Add(years[gi]); int dec = years[gi] / 10 * 10; decades[dec] = decades.GetValueOrDefault(dec) + 1; }
                ovlens.Add(overviewOf[idxToId[gi]].Length);
                if (sources[gi] == "movielens") rcsMl.Add(rCounts[gi]); else rcsTm.Add(rCounts[gi]);
                rats.Add(ratings[gi]);
                var gs = genresAll[gi].Split('|');
                if (gs.Length > 1)
                {
                    multiGenre++;
                    foreach (var g2 in gs.Skip(1)) secGenres[g2] = secGenres.GetValueOrDefault(g2) + 1;
                }
            }
            double p25 = 0, p75 = 0;
            { var sorted = ovlens.ToArray(); Array.Sort(sorted);
              p25 = sorted[(int)(0.25 * (sorted.Length - 1))]; p75 = sorted[(int)(0.75 * (sorted.Length - 1))]; }
            var decFrac = decades.ToDictionary(kv => kv.Key.ToString(), kv => Math.Round(kv.Value / (double)yrs.Count, 4));
            // secondary-genre lift vs the whole genre
            var overall = new Dictionary<string, int>();
            for (int i = 0; i < n; i++)
            {
                var gs = genresAll[members[i]].Split('|');
                foreach (var g2 in gs.Skip(1)) overall[g2] = overall.GetValueOrDefault(g2) + 1;
            }
            var lifts = secGenres.OrderByDescending(kv =>
                    (double)kv.Value / sizes[c] / ((double)overall.GetValueOrDefault(kv.Key) / n))
                .Take(6)
                .Select(kv => new Dictionary<string, object>
                {
                    ["genre"] = kv.Key,
                    ["count"] = kv.Value,
                    ["fracInCluster"] = Math.Round(kv.Value / (double)sizes[c], 4),
                    ["lift"] = Math.Round((double)kv.Value / sizes[c] / ((double)overall.GetValueOrDefault(kv.Key) / n), 3),
                }).ToArray();
            outd["cluster" + c] = new Dictionary<string, object>
            {
                ["yearMean"] = yrs.Count > 0 ? Math.Round(yrs.Average(), 1) : 0,
                ["yearMedian"] = yrs.Count > 0 ? Median(yrs) : 0,
                ["decadeFractions"] = decFrac,
                ["overviewLenMean"] = Math.Round(ovlens.Average(), 1),
                ["overviewLenMedian"] = Median(ovlens),
                ["overviewLenP25P75"] = new[] { p25, p75 },
                ["ratingCountMedianMovielens"] = rcsMl.Count > 0 ? Median(rcsMl) : 0,
                ["ratingCountMedianTmdb"] = rcsTm.Count > 0 ? Median(rcsTm) : 0,
                ["avgRatingMean"] = Math.Round(rats.Average(), 3),
                ["multiGenreFraction"] = Math.Round(multiGenre / (double)sizes[c], 4),
                ["topSecondaryGenres"] = lifts,
            };
        }
        return outd;
    }
    var attrsP3 = ClusterAttrs(P3, "pca3-k2");
    var attrsF = ClusterAttrs(Pf2, "full1998-k2");

    // Per-genre composition cross-tabs under the full-space k=2 partition
    var partAll = JsonDocument.Parse(File.ReadAllText("partitions.json")).RootElement;
    var genreComp = new List<Dictionary<string, object>>();
    foreach (var gName in new[] { "Comedy", "Drama", "Action", "Animation", "Crime", "Horror", "Adventure", "Documentary", "Sci-Fi" })
    {
        var gE = partAll.GetProperty(gName);
        var gl = gE.GetProperty("full1998K2").EnumerateArray().Select(e => e.GetInt32()).ToArray();
        var g3 = gE.GetProperty("pca3K2").EnumerateArray().Select(e => e.GetInt32()).ToArray();
        var gMembers = new List<int>();
        for (int i = 0; i < nMovies; i++) if (pca3[i] != null && primGen[i] == gName) gMembers.Add(i);
        var srcF = new int[2, 2]; var tyF = new int[2, 2];
        var src3 = new int[2, 2]; var ty3 = new int[2, 2];
        for (int l = 0; l < gMembers.Count; l++)
        {
            int i = gMembers[l];
            int s = sources[i] == "movielens" ? 0 : 1;
            int t = medTypes[i] == "movie" ? 0 : 1;
            srcF[gl[l], s]++; tyF[gl[l], t]++;
            src3[g3[l], s]++; ty3[g3[l], t]++;
        }
        genreComp.Add(new Dictionary<string, object>
        {
            ["genre"] = gName,
            ["n"] = gMembers.Count,
            ["sourceFracFullK2"] = new[] { Math.Round(srcF[0, 0] / (double)(srcF[0, 0] + srcF[0, 1]), 3), Math.Round(srcF[1, 0] / (double)(srcF[1, 0] + srcF[1, 1]), 3) },
            ["typeFracFullK2"] = new[] { Math.Round(tyF[0, 0] / (double)(tyF[0, 0] + tyF[0, 1]), 3), Math.Round(tyF[1, 0] / (double)(tyF[1, 0] + tyF[1, 1]), 3) },
            ["sourceFrac3DK2"] = new[] { Math.Round(src3[0, 0] / (double)(src3[0, 0] + src3[0, 1]), 3), Math.Round(src3[1, 0] / (double)(src3[1, 0] + src3[1, 1]), 3) },
            ["typeFrac3DK2"] = new[] { Math.Round(ty3[0, 0] / (double)(ty3[0, 0] + ty3[0, 1]), 3), Math.Round(ty3[1, 0] / (double)(ty3[1, 0] + ty3[1, 1]), 3) },
        });
    }

    // ---------- linguistic templates in the full overviews ----------
    bool Matches(string ov, string pattern) => Regex.IsMatch(ov, pattern, RegexOptions.IgnoreCase);
    string Opening(string ov, int words)
    {
        var toks = Regex.Matches(ov.ToLowerInvariant(), "[a-z0-9']+");
        var sb = new StringBuilder();
        for (int t = 0; t < Math.Min(words, toks.Count); t++) { if (t > 0) sb.Append(' '); sb.Append(toks[t].Value); }
        return sb.ToString();
    }
    var families = new (string Name, string Pattern)[]
    {
        ("isA_intro",      @"^[^.]{0,80}\bis (a|an) "),
        ("isA_year_film",  @"^[^.]{0,80}\bis (a|an) \d{4} [^.]{0,60} (film|movie)"),
        ("teaser_opening", @"^(When|As|Set|In|After|Following|Every|Life|Two|A)\b"),
        ("directedBy",     @"directed by"),
        ("stars",          @"\bstars\b"),
        ("voiceCast",      @"\bvoices\b|\bvoice of\b"),
    };
    var templates = new Dictionary<string, object>();
    foreach (var (fname, pat) in families)
    {
        var row = new Dictionary<string, object>();
        for (int c = 0; c < 2; c++)
        {
            int hit = 0, tot = 0;
            for (int i = 0; i < n; i++)
            {
                if (Pf2[i] != c) continue;
                tot++;
                if (Matches(overviewOf[idxToId[members[i]]], pat)) hit++;
            }
            row["cluster" + c] = tot > 0 ? Math.Round(hit / (double)tot, 4) : (double?)null;
            row["cluster" + c + "Hits"] = hit;
        }
        templates[fname] = row;
    }
    // opening bigrams / trigrams per cluster, with lift vs the other cluster
    Dictionary<string, object> Openings(int words, int top)
    {
        var cnt = new Dictionary<string, int>[2];
        cnt[0] = new Dictionary<string, int>();
        cnt[1] = new Dictionary<string, int>();
        var sizes = new int[2];
        for (int i = 0; i < n; i++)
        {
            sizes[Pf2[i]]++;
            var op = Opening(overviewOf[idxToId[members[i]]], words);
            if (op.Length > 0) cnt[Pf2[i]][op] = cnt[Pf2[i]].GetValueOrDefault(op) + 1;
        }
        var rows = new List<Dictionary<string, object>>();
        var all = cnt[0].Keys.Concat(cnt[1].Keys).Distinct()
            .OrderByDescending(k => cnt[0].GetValueOrDefault(k) + cnt[1].GetValueOrDefault(k))
            .Take(top * 2);
        foreach (var k in all)
        {
            int c0 = cnt[0].GetValueOrDefault(k), c1 = cnt[1].GetValueOrDefault(k);
            double f0 = c0 / (double)sizes[0], f1 = c1 / (double)sizes[1];
            rows.Add(new Dictionary<string, object>
            {
                ["opening"] = k,
                ["c0"] = c0, ["c1"] = c1,
                ["liftC0"] = f1 > 0 ? Math.Round(f0 / f1, 2) : (double?)null,
                ["liftC1"] = f0 > 0 ? Math.Round(f1 / f0, 2) : (double?)null,
            });
        }
        return new Dictionary<string, object> { ["sizes"] = sizes, ["rows"] = rows };
    }
    templates["bigrams"] = Openings(2, 12);
    templates["trigrams"] = Openings(3, 8);

    // ---------- representative movies ----------
    List<Dictionary<string, object>> Reps(int[] labels, float[,] D, float[][] spaceXs, int nearest, int farthest, bool byCosine)
    {
        var centroids = new float[2][];
        for (int c = 0; c < 2; c++)
        {
            var acc = new double[spaceXs[0].Length];
            int cnt2 = 0;
            for (int i = 0; i < n; i++) if (labels[i] == c) { cnt2++; for (int t = 0; t < acc.Length; t++) acc[t] += spaceXs[i][t]; }
            centroids[c] = acc.Select(a => (float)(a / cnt2)).ToArray();
            // normalise so dot() ranks by cosine when the space is the unit-sphere embedding
            if (byCosine)
            {
                double nrm = 0; foreach (var x in centroids[c]) nrm += (double)x * x;
                nrm = Math.Sqrt(nrm);
                for (int t = 0; t < centroids[c].Length; t++) centroids[c][t] = (float)(centroids[c][t] / nrm);
            }
        }
        var rows = new List<Dictionary<string, object>>();
        for (int c = 0; c < 2; c++)
        {
            var scored = new List<(double s, int i)>();
            for (int i = 0; i < n; i++)
            {
                if (labels[i] != c) continue;
                double s;
                if (byCosine)
                {
                    s = 0;
                    for (int t = 0; t < spaceXs[i].Length; t++) s += (double)spaceXs[i][t] * centroids[c][t];
                }
                else
                {
                    s = 0;
                    for (int t = 0; t < spaceXs[i].Length; t++) { double d = spaceXs[i][t] - centroids[c][t]; s += d * d; }
                    s = -Math.Sqrt(s); // negate: larger = closer
                }
                scored.Add((s, i));
            }
            scored.Sort((a, b) => b.s.CompareTo(a.s));
            for (int t = 0; t < Math.Min(nearest, scored.Count); t++) rows.Add(RepRow(scored[t].i, c, "nearest", scored[t].s));
            for (int t = 0; t < Math.Min(farthest, scored.Count); t++) rows.Add(RepRow(scored[scored.Count - 1 - t].i, c, "farthest", scored[scored.Count - 1 - t].s));
        }
        return rows;
    }
    Dictionary<string, object> RepRow(int i, int cluster, string kind, double score)
    {
        int gi = members[i];
        int id = idxToId[gi];
        var ov = overviewOf[id];
        return new Dictionary<string, object>
        {
            ["cluster"] = cluster,
            ["kind"] = kind,
            ["score"] = Math.Round(score, 4),
            ["id"] = id,
            ["title"] = titles[gi],
            ["year"] = years[gi],
            ["source"] = sources[gi],
            ["mediaType"] = medTypes[gi],
            ["ratingCount"] = rCounts[gi],
            ["avgRating"] = ratings[gi],
            ["overviewExcerpt"] = ov.Length > 240 ? ov[..240] : ov,
        };
    }
    var repsFull = Reps(Pf2, Df, xs, 10, 5, byCosine: true);
    var reps3D = Reps(P3, D3, X3, 6, 3, byCosine: false);

    var opt = new JsonSerializerOptions { WriteIndented = true, NumberHandling = JsonNumberHandling.AllowNamedFloatingPointLiterals };
    File.WriteAllText("findings-deep.json", JsonSerializer.Serialize(new
    {
        cross,
        nnStats,
        attrsP3,
        attrsF,
        genreComp,
        templates,
        repsFull,
        reps3D,
    }, opt));
    Console.WriteLine("cross-space silhouette + ARI:");
    foreach (var (k, v) in cross) Console.WriteLine($"  {k,-18} {v}");
    Console.WriteLine("neighbourhood intra-cluster fractions (10-NN, within genre):");
    foreach (var (k, v) in nnStats) Console.WriteLine($"  {k,-22} {v}");
    Console.WriteLine("template fractions per full-space cluster (c0/c1):");
    foreach (var (k, v) in templates)
    {
        if (v is Dictionary<string, object> row && row.ContainsKey("cluster0"))
            Console.WriteLine($"  {k,-16} c0={row["cluster0"]} ({row["cluster0Hits"]})  c1={row["cluster1"]} ({row["cluster1Hits"]})");
    }
    Console.WriteLine("representative full-space cluster-0 nearest (title | year | source | type):");
    foreach (var r in repsFull.Where(r => (int)r["cluster"] == 0 && (string)r["kind"] == "nearest").Take(10))
        Console.WriteLine($"  {r["title"]} | {r["year"]} | {r["source"]} | {r["mediaType"]} | cos={r["score"]}");
    Console.WriteLine("wrote findings-deep.json");
}

if (stage == "load") { /* integrity output above is the deliverable */ }
else if (stage == "sweep") RunSweep();
else if (stage == "deep") RunDeep();
else throw new InvalidOperationException($"stage '{stage}' not implemented yet");