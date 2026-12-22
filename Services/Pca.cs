namespace MovieRecommender.Services;

/// <summary>
/// Shared PCA (power iteration with deflation, seeded) used by the viz export AND the
/// genre-discovery benchmark, so both reduce the 1998-d space identically. Fine for
/// 3 components on a few thousand × 1998 matrix; a real pipeline would use a proper
/// SVD, but this keeps the demo dependency-free.
/// </summary>
internal static class Pca
{
    public static (double[][] Vectors, double[] ExplainedVariance) PrincipalComponents(double[][] data, int k, CancellationToken ct)
    {
        var n = data.Length;
        var d = data[0].Length;
        var total = data.Sum(row => row.Sum(v => v * v)) / n;
        var vectors = new double[k][];
        var variance = new double[k];
        var residual = data.Select(r => (double[])r.Clone()).ToArray();
        var rng = new Random(42);

        for (var c = 0; c < k; c++)
        {
            var v = new double[d];
            for (var j = 0; j < d; j++) v[j] = rng.NextDouble() - 0.5;
            Normalise(v);

            for (var iter = 0; iter < 60; iter++)
            {
                ct.ThrowIfCancellationRequested();
                // v ← Xᵀ (X v), normalised — converges to the top eigenvector of XᵀX.
                var xv = new double[n];
                for (var i = 0; i < n; i++) xv[i] = Dot(residual[i], v);
                var next = new double[d];
                for (var i = 0; i < n; i++)
                    for (var j = 0; j < d; j++) next[j] += residual[i][j] * xv[i];
                Normalise(next);
                v = next;
            }

            var proj = residual.Select(r => Dot(r, v)).ToArray();
            variance[c] = proj.Sum(p => p * p) / n / total;
            vectors[c] = v;

            // Deflate: remove this component so the next iteration finds the next one.
            for (var i = 0; i < n; i++)
                for (var j = 0; j < d; j++) residual[i][j] -= proj[i] * v[j];
        }

        return (vectors, variance);
    }

    public static double[] Project(double[] row, (double[][] Vectors, double[] _) basis)
        => basis.Vectors.Select(v => Dot(row, v)).ToArray();

    // Fit all points into roughly [-1, 1]³ while keeping aspect ratio (one shared factor).
    // Note: this is a uniform scale + shift, so k-nearest-neighbour rankings over the
    // projected points are unchanged by it (all distances scale by the same factor).
    public static (double Factor, double[] Offset) NormaliseToUnitCube(double[][] coords)
    {
        var min = new double[3]; var max = new double[3];
        Array.Fill(min, double.MaxValue); Array.Fill(max, double.MinValue);
        foreach (var c in coords)
            for (var k = 0; k < 3; k++) { min[k] = Math.Min(min[k], c[k]); max[k] = Math.Max(max[k], c[k]); }

        var span = Enumerable.Range(0, 3).Max(k => max[k] - min[k]);
        var factor = 2.0 / span;
        var offset = new double[3];
        for (var k = 0; k < 3; k++) offset[k] = (min[k] + max[k]) / 2 * factor;

        foreach (var c in coords)
            for (var k = 0; k < 3; k++) c[k] = c[k] * factor - offset[k];

        return (factor, offset);
    }

    public static double Dot(double[] a, double[] b) { double s = 0; for (var i = 0; i < a.Length; i++) s += a[i] * b[i]; return s; }
    public static double Dot(float[] a, float[] b) { double s = 0; for (var i = 0; i < a.Length; i++) s += (double)a[i] * b[i]; return s; }
    public static void Normalise(double[] v) { var l = Math.Sqrt(v.Sum(x => x * x)); for (var i = 0; i < v.Length; i++) v[i] /= l; }
}