#!/usr/bin/env python3
"""Generate docs/data/writing-style.json — per-movie overview writing style and
true overview length, keyed by movie id.

Classification methodology is IDENTICAL to the cluster research in this folder
(see research-report.md, §2 and analyzer-Program.cs "linguistic templates"):
  missing       — the movie has no overview in the database
  encyclopaedic — full overview matches  ^[^.]{0,80}\\bis (a|an) \\d{4} [^.]{0,60} (film|movie)
  teaser        — else matches           ^(When|As|Set|In|After|Following|Every|Life|Two|A)\\b
  other         — else
(matching is case-insensitive; encyclopaedic is tested first, exactly as in the
research cross-tabs — the two openings are mutually exclusive in practice).

The database is read via a READ-ONLY sqlcmd SELECT (no writes, no schema changes).
Raw embeddings are never read or exposed. After writing, the script validates
against the research anchors (Action titles in the content-only dataset and the
number of encyclopaedic among them) and exits non-zero on any discrepancy.

Usage:  python3 writing_style_export.py [--meta PATH]
        --meta reuses an existing sqlcmd dump instead of querying the database.
"""
import json
import re
import subprocess
import sys
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
MOVIES_JSON = REPO / "docs/data/movies.json"
OUT_JSON = REPO / "docs/data/writing-style.json"

ENCY = re.compile(r"^[^.]{0,80}\bis (a|an) \d{4} [^.]{0,60} (film|movie)", re.I)
TEAS = re.compile(r"^(When|As|Set|In|After|Following|Every|Life|Two|A)\b", re.I)

SQLCMD = "/opt/homebrew/bin/sqlcmd"
CONN = ["-S", "localhost,1433", "-U", "sa", "-P", "YourStrong!Passw0rd", "-C", "-d", "MovieRec"]
DUMP_Q = (
    "SET NOCOUNT ON; "
    "SELECT MovieId, ISNULL(LEN(Overview), 0), "
    "REPLACE(REPLACE(REPLACE(REPLACE(ISNULL(Overview, ''), CHAR(13), ' '), CHAR(10), ' '), CHAR(9), ' '), '|', '/') "
    "FROM Movies"
)


def read_meta(meta_path: str | None) -> dict[int, tuple[int, str]]:
    """movie id -> (db_len, sanitized overview)."""
    if meta_path:
        raw = Path(meta_path).read_text().splitlines()
    else:
        proc = subprocess.run([SQLCMD, *CONN, "-h", "-1", "-W", "-y", "0", "-s", "|", "-Q", DUMP_Q],
                              capture_output=True, text=True, check=True)
        raw = proc.stdout.splitlines()
    out: dict[int, tuple[int, str]] = {}
    for line in raw:
        if not line.strip():
            continue
        f = line.split("|")
        if len(f) != 3:
            raise SystemExit(f"unexpected dump row ({len(f)} fields): {line[:80]!r}")
        mid, dblen, ov = int(f[0]), int(f[1]), f[2]
        if len(ov) != dblen:
            raise SystemExit(f"movie {mid}: sanitized length {len(ov)} != DB LEN {dblen} — dump corrupted?")
        out[mid] = (dblen, ov)
    return out


def classify(meta: dict[int, tuple[int, str]], mid: int) -> str:
    dblen, ov = meta.get(mid, (0, ""))
    if dblen == 0 or not ov:
        return "missing"
    if ENCY.search(ov):
        return "encyclopaedic"
    if TEAS.search(ov):
        return "teaser"
    return "other"


def main() -> None:
    meta_path = sys.argv[sys.argv.index("--meta") + 1] if "--meta" in sys.argv else None
    data = json.loads(MOVIES_JSON.read_text())
    movies = data["movies"]
    co = data["datasets"]["contentOnly"]

    meta = read_meta(meta_path)
    missing_rows = [m["id"] for m in movies if m["id"] not in meta]
    if missing_rows:
        raise SystemExit(f"{len(missing_rows)} movies have no database row (e.g. {missing_rows[:5]})")

    style_by_id: dict[str, str] = {}
    len_by_id: dict[str, int] = {}
    for m in movies:
        mid = m["id"]
        style_by_id[str(mid)] = classify(meta, mid)
        dblen, ov = meta[mid]
        if dblen > 0:
            len_by_id[str(mid)] = len(ov)

    out = {
        "version": 1,
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "method": ("regex classification of the full database overview — identical to the cluster "
                   "research (research/cluster-analysis/research-report.md); encyclopaedic tested "
                   "first, then teaser, else other; missing = no overview"),
        "classes": ["encyclopaedic", "teaser", "other", "missing"],
        "styleById": style_by_id,
        "lenById": len_by_id,
    }
    OUT_JSON.write_text(json.dumps(out, separators=(",", ":")) + "\n")
    size_kb = OUT_JSON.stat().st_size / 1024

    # ---- validation against the research anchors (computed, never hard-coded) ----
    errors: list[str] = []
    class_tot = Counter(style_by_id.values())
    # anchor 1: Action primary genre present in the content-only dataset
    action_ids = [m["id"] for i, m in enumerate(movies)
                  if co["pca"][i] is not None and m["g"].split("|")[0] == "Action"]
    # anchor 2: encyclopaedic among them (research found 619 of 2476)
    action_enc = sum(1 for mid in action_ids if style_by_id[str(mid)] == "encyclopaedic")
    checks = [
        ("Action titles in content-only dataset", len(action_ids), 2476),
        ("Action titles with encyclopaedic introductions", action_enc, 619),
    ]
    for name, got, want in checks:
        status = "ok " if got == want else "FAIL"
        print(f"  [{status}] {name}: {got} (research anchor: {want})")
        if got != want:
            errors.append(f"{name}: {got} != {want}")
    # per-source style mix within Action (research cross-tab: ML 0.346/0.265, TMDB 0.003/0.382)
    src_of = {m["id"]: m["s"] for m in movies}
    src_mix: dict[str, Counter] = {}
    for mid in action_ids:
        src_mix.setdefault(src_of[mid], Counter())[style_by_id[str(mid)]] += 1
    for src in ("movielens", "tmdb"):
        tot = sum(src_mix[src].values())
        enc = src_mix[src]["encyclopaedic"] / tot
        teas = src_mix[src]["teaser"] / tot
        print(f"  [info] Action {src}: encyclopaedic={enc:.3f} teaser={teas:.3f} (n={tot})")
    if abs(src_mix["movielens"]["encyclopaedic"] / sum(src_mix["movielens"].values()) - 0.346) > 0.005:
        errors.append("Action MovieLens encyclopaedic fraction drifted from research (0.346)")
    print(f"  [info] class totals: {dict(class_tot)}")
    lens = sorted(len_by_id.values())
    print(f"  [info] overview length: min={lens[0]} median={lens[(len(lens)-1)//2]} max={lens[-1]} "
          f"({len(lens)} movies with an overview)")
    print(f"  [ok ] wrote {OUT_JSON.relative_to(REPO)} ({size_kb:.0f} KB)")

    if errors:
        print("VALIDATION FAILED:")
        for e in errors:
            print("  -", e)
        sys.exit(1)
    print("validation passed")


if __name__ == "__main__":
    main()