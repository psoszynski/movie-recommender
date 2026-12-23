using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace MovieRecommender.Migrations;

/// <inheritdoc />
public partial class _20261223101230_TmdbOnlyCorpus : Migration
{
    /// <inheritdoc />
    protected override void Up(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.DropTable(
            name: "Ratings");

        migrationBuilder.DropTable(
            name: "Tags");

        migrationBuilder.DropColumn(
            name: "Source",
            table: "Movies");

        migrationBuilder.RenameColumn(
            name: "RatingCount",
            table: "Movies",
            newName: "VoteCount");

        // Retire the MovieLens corpus — the project is now TMDB-only. TMDB ids are
        // offset at import (movies 10M+, series 20M+), so every row below 10M is a
        // MovieLens title. This is a one-way door: the rows are not recoverable here
        // (re-importing MovieLens would need the archived importer + re-embedding).
        migrationBuilder.Sql("DELETE FROM Movies WHERE MovieId < 10000000;");
    }

    /// <inheritdoc />
    /// <remarks>
    /// Reverses the schema changes only. The MovieLens rows deleted in <see cref="Up"/>
    /// are NOT restored — there is no way to recreate them from this migration.
    /// </remarks>
    protected override void Down(MigrationBuilder migrationBuilder)
    {
        migrationBuilder.RenameColumn(
            name: "VoteCount",
            table: "Movies",
            newName: "RatingCount");

        migrationBuilder.AddColumn<string>(
            name: "Source",
            table: "Movies",
            type: "nvarchar(20)",
            maxLength: 20,
            nullable: false,
            defaultValue: "movielens");

        migrationBuilder.CreateTable(
            name: "Ratings",
            columns: table => new
            {
                Id = table.Column<long>(type: "bigint", nullable: false)
                    .Annotation("SqlServer:Identity", "1, 1"),
                MovieId = table.Column<int>(type: "int", nullable: false),
                RatedAt = table.Column<DateTime>(type: "datetime2", nullable: false),
                Stars = table.Column<float>(type: "real", nullable: false),
                UserId = table.Column<int>(type: "int", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_Ratings", x => x.Id);
                table.ForeignKey(
                    name: "FK_Ratings_Movies_MovieId",
                    column: x => x.MovieId,
                    principalTable: "Movies",
                    principalColumn: "MovieId",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateTable(
            name: "Tags",
            columns: table => new
            {
                Id = table.Column<long>(type: "bigint", nullable: false)
                    .Annotation("SqlServer:Identity", "1, 1"),
                MovieId = table.Column<int>(type: "int", nullable: false),
                Text = table.Column<string>(type: "nvarchar(200)", maxLength: 200, nullable: false),
                UserId = table.Column<int>(type: "int", nullable: false)
            },
            constraints: table =>
            {
                table.PrimaryKey("PK_Tags", x => x.Id);
                table.ForeignKey(
                    name: "FK_Tags_Movies_MovieId",
                    column: x => x.MovieId,
                    principalTable: "Movies",
                    principalColumn: "MovieId",
                    onDelete: ReferentialAction.Cascade);
            });

        migrationBuilder.CreateIndex(
            name: "IX_Ratings_MovieId",
            table: "Ratings",
            column: "MovieId");

        migrationBuilder.CreateIndex(
            name: "IX_Ratings_UserId_MovieId",
            table: "Ratings",
            columns: new[] { "UserId", "MovieId" },
            unique: true);

        migrationBuilder.CreateIndex(
            name: "IX_Tags_MovieId",
            table: "Tags",
            column: "MovieId");
    }
}
