using System.ComponentModel.DataAnnotations;
using Microsoft.Data.SqlTypes;

namespace MovieRecommender.Models;

/// <summary>
/// One TMDB title (movie or series) with its plot overview and semantic embedding.
///
/// Design notes:
///  * MovieId is the TMDB id (not an IDENTITY column) so that imports can supply it
///    directly without an id-remapping step.
///  * Overview and Embedding are nullable on purpose: the import brings the overview
///    with the result, and `embed` is a separate resumable pass. "NULL" means "not done
///    yet", which makes each command idempotent.
///  * Embedding is stored in SQL Server's native vector(1998) column — the maximum for
///    the GA float32 base type; qwen3-embedding:8b is truncated to fit, see
///    <see cref="EmbeddingConfig"/>.
/// </summary>
public class Movie
{
    public int MovieId { get; set; }

    [MaxLength(300)]
    public required string Title { get; set; }

    /// <summary>Publication year from the TMDB result. Null if missing.</summary>
    public int? Year { get; set; }

    /// <summary>Pipe-separated genres, e.g. "Adventure|Animation|Children".</summary>
    [MaxLength(200)]
    public required string Genres { get; set; }

    /// <summary>TMDB id; movie and TV ids live in separate namespaces.</summary>
    public int? TmdbId { get; set; }

    /// <summary>"movie" or "tv". TMDB movie and TV ids live in separate namespaces.</summary>
    [MaxLength(10)]
    public string MediaType { get; set; } = "movie";

    /// <summary>Plot summary, fetched together with the TMDB import result.</summary>
    public string? Overview { get; set; }

    /// <summary>
    /// Denormalised vote aggregates (TMDB vote_average / 2 and vote_count), computed once
    /// at import time so that search queries can filter/sort on them without re-reading
    /// the raw vote figures every time.
    /// </summary>
    public double? AvgRating { get; set; }
    public int VoteCount { get; set; }

    /// <summary>
    /// The exact text that was embedded. Stored so you can (a) inspect what the model "saw"
    /// and (b) detect when the source text changed and the vector needs recomputing.
    /// </summary>
    public string? EmbeddingText { get; set; }

    /// <summary>
    /// Which embedding model produced the vector. Vectors from different models are not
    /// comparable, so `embed --force` after a model change must wipe and recompute.
    /// </summary>
    [MaxLength(100)]
    public string? EmbeddingModel { get; set; }

    /// <summary>
    /// SqlVector&lt;float&gt; is the EF Core 10+/Microsoft.Data.SqlClient type that maps to
    /// the T-SQL `vector(n)` column. Nullable: NULL until the `embed` command runs.
    /// </summary>
    public SqlVector<float>? Embedding { get; set; }
}

public static class EmbeddingConfig
{
    /// <summary>
    /// qwen3-embedding:8b natively produces 4096-d vectors, but SQL Server's float32 vector
    /// column caps at 1998 dims (float16 would allow 3996, at the cost of a preview feature
    /// flag and mixed-type restrictions). So we request the Matryoshka-truncated 1998-d
    /// prefix from Ollama — the model is MRL-trained, so the leading components carry the
    /// most signal, and Ollama re-normalises the result. Passed via
    /// EmbeddingGenerationOptions.Dimensions on every embedding call.
    /// </summary>
    public const int Dimensions = 1998;
    public const string ModelName = "qwen3-embedding:8b";

    /// <summary>
    /// Asymmetric prefixes are a nomic-embed-text convention ("search_document: " /
    /// "search_query: "). qwen3-embedding needs none — plain text works for both
    /// documents and queries — so these are empty for the current model.
    /// </summary>
    public const string DocumentPrefix = "";
    public const string QueryPrefix = "";
}
