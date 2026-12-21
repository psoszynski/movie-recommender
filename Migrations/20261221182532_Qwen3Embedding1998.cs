using Microsoft.Data.SqlTypes;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace MovieRecommender.Migrations;

/// <inheritdoc />
public partial class _20261221182532_Qwen3Embedding1998 : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        // Model switch nomic-embed-text (768-d) -> qwen3-embedding:8b (1998-d, MRL-truncated).
        // Old vectors are incompatible on every axis — different model, different space,
        // different dimension — and SQL Server cannot ALTER a vector column to a different
        // dimension anyway. Drop + re-add is the honest migration; the staleness markers are
        // reset so `embed` (resumable) repopulates everything from scratch.
        migrationBuilder.Sql("UPDATE Movies SET EmbeddingText = NULL, EmbeddingModel = NULL");

        migrationBuilder.DropColumn(
            name: "Embedding",
            table: "Movies");

        migrationBuilder.AddColumn<SqlVector<float>>(
            name: "Embedding",
            table: "Movies",
            type: "vector(1998)",
            nullable: true);
    }

    /// <inheritdoc />
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        // Rollback restores the old column shape; embeddings stay NULL either way —
        // vectors from the two models are not comparable, so `embed` must rerun regardless.
        migrationBuilder.DropColumn(
            name: "Embedding",
            table: "Movies");

        migrationBuilder.AddColumn<SqlVector<float>>(
            name: "Embedding",
            table: "Movies",
            type: "vector(768)",
            nullable: true);
    }
}
