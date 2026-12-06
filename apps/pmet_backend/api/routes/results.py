from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import FileResponse, Response
from pathlib import Path
import heapq
from functools import lru_cache
from itertools import islice
from typing import Optional

from ...config import config
import json

from ...services import sites as site_service
from ..models.results import GenesUsedResponse, ResultRowsResponse, ResultSummaryResponse, SitesResponse

router = APIRouter(prefix="/results", tags=["results"])


def _find_output_file(task_id: str) -> Path:
    result_dir = config.RESULT_DIR / task_id
    if not result_dir.exists():
        raise HTTPException(status_code=404, detail="Results not found")

    # New layout: results/app/<task_id>/pairing/motif_output.txt. Older runs
    # wrote it flat — keep flat paths as fallbacks so historical tasks
    # remain readable.
    candidates = (
        result_dir / "pairing" / "motif_output.txt",
        result_dir / "motif_output.txt",
        result_dir / "PMET_OUTPUT.txt",
    )
    for path in candidates:
        if path.exists():
            return path

    raise HTTPException(status_code=404, detail="Output file not found")


def _parse_row(row: list[str]) -> dict:
    return {
        "cluster": row[0] if len(row) > 0 else "",
        "motif1": row[1] if len(row) > 1 else "",
        "motif2": row[2] if len(row) > 2 else "",
        "gene_num": int(row[3]) if len(row) > 3 else 0,
        "total_genes": int(row[4]) if len(row) > 4 else 0,
        "cluster_genes": int(row[5]) if len(row) > 5 else 0,
        "p_value": float(row[6]) if len(row) > 6 else 1.0,
        "p_adj_bh": float(row[7]) if len(row) > 7 else 1.0,
        "p_adj_bonf": float(row[8]) if len(row) > 8 else 1.0,
        "p_adj_global": float(row[9]) if len(row) > 9 else 1.0,
        "genes": [g for g in row[10].split(";") if g] if len(row) > 10 and row[10] else [],
    }


def _read_rows(path: Path):
    """(adjusted p-value or None, row) for every result row."""
    with open(path) as f:
        next(f, None)
        for line in f:
            row = line.rstrip("\n").split("\t")       # three times as fast as csv
            if len(row) < 8:
                continue
            try:
                yield float(row[7]), row
            except ValueError:
                yield None, row


# A large library gives millions of rows, so the answers are kept; `mtime` makes
# a rewritten file count as new. Only the requested rows are held in memory.
@lru_cache(maxsize=32)
def _select_rows(path: Path, mtime: int, cluster: Optional[str], p_adj_max: float,
                 limit: int, offset: int, sort: bool) -> tuple[int, list[dict]]:
    total = 0

    def matching():
        nonlocal total
        for p_bh, row in _read_rows(path):
            if p_bh is not None and p_bh <= p_adj_max and (not cluster or row[0] == cluster):
                total += 1
                yield p_bh, row

    rows = matching()
    if sort:
        page = heapq.nsmallest(offset + limit, rows, key=lambda item: item[0])[offset:]
    else:
        page = list(islice(rows, offset, offset + limit))
        for _ in rows:      # count the rest
            pass
    return total, [_parse_row(row) for _, row in page]


@lru_cache(maxsize=256)
def _summarize(path: Path, mtime: int) -> dict:
    clusters: dict[str, int] = {}
    motifs: set[str] = set()
    significant_005 = 0
    num_bins = 50
    hist_bins = [0] * num_bins
    for p_bh, row in _read_rows(path):
        clusters[row[0]] = clusters.get(row[0], 0) + 1
        motifs.add(row[1])
        motifs.add(row[2])
        if p_bh is None:
            continue
        if p_bh < 0.05:
            significant_005 += 1
        hist_bins[min(int(p_bh * num_bins), num_bins - 1)] += 1
    return {
        "total_pairs": sum(clusters.values()),
        "num_clusters": len(clusters),
        "clusters": [{"name": k, "count": v} for k, v in sorted(clusters.items())],
        "num_unique_motifs": len(motifs),
        "significant_pairs_005": significant_005,
        "histogram": {"bin_edges": [i / num_bins for i in range(num_bins + 1)], "counts": hist_bins},
    }


@lru_cache(maxsize=16)
def _significant(path: Path, mtime: int) -> tuple[bytes, dict[str, int]]:
    """The header and the rows with a Bonferroni p.adj below 1, and the genes of each cluster.

    A row at 1 can never pass the page's p.adj filter, and is most of a large file. The page
    still needs, for its 5% gene filter, how many genes each cluster has in all the rows.
    """
    kept: list[str] = []
    genes: dict[str, set[str]] = {}
    with open(path) as f:
        kept.append(next(f, ""))
        for line in f:
            row = line.rstrip("\n").split("\t")
            if len(row) < 8:
                continue
            if len(row) > 10:
                genes.setdefault(row[0], set()).update(g for g in row[10].strip().split(";") if g)
            try:
                bonf = float(row[8]) if len(row) > 8 else 1.0
            except ValueError:
                continue
            if bonf < 1:
                kept.append(line if line.endswith("\n") else line + "\n")
    return "".join(kept).encode(), {cluster: len(found) for cluster, found in genes.items()}


@router.get("/{task_id}/raw", response_class=FileResponse, responses={200: {"content": {"text/tab-separated-values": {}}}})
async def get_task_raw_output(
    task_id: str,
    significant: bool = Query(
        False,
        description="Only the rows with a Bonferroni p.adj below 1; X-Cluster-Genes then gives each "
        "cluster's number of genes over all rows, as JSON.",
    ),
):
    """Return the task's motif_output.txt as a plain text/tab-separated
    file, with no row cap and no server-side filtering.

    Why this exists alongside `/{task_id}`: the JSON endpoint applies a
    paginated `limit` (default 200, hard ceiling 5000) and returns
    rows in file order, which is the order pair_parallel writes them
    — basically by cluster + motif name, *not* by significance. For
    inputs with > limit rows that's enough: the visualizer's
    motif-selection scoring needs every row to compute Σ −log10(p_adj)
    correctly, and the most significant pairs can sit anywhere in the
    file. Truncation produced different heatmaps than the file-upload
    path for the same task (verified on pmet_04359f067bbd: 18984
    rows, only 360 Bonferroni-significant, 5000-row truncation
    silently dropped most of those).

    This endpoint hands the raw file back so the frontend can run
    parsePmetFile against the same bytes that the upload-zone path
    feeds — single source of truth, no truncation, no parser drift.
    """
    output_file = _find_output_file(task_id)
    if significant:
        body, cluster_genes = _significant(output_file, output_file.stat().st_mtime_ns)
        return Response(
            body,
            media_type="text/tab-separated-values",
            headers={"X-Content-Size": str(len(body)), "X-Cluster-Genes": json.dumps(cluster_genes)},
        )
    return FileResponse(
        output_file,
        media_type="text/tab-separated-values",
        # Keep the original filename so a curl > file.txt naturally
        # ends up with motif_output.txt; not a download trigger
        # (frontend reads it as text via fetch().text()).
        filename="motif_output.txt",
        # nginx may gzip the body and drop Content-Length; the page shows
        # its download against this.
        headers={"X-Content-Size": str(output_file.stat().st_size)},
    )


@router.get("/{task_id}", response_model=ResultRowsResponse)
# Not async: reading a large file must not stop the other requests.
def get_task_results(
    task_id: str,
    cluster: Optional[str] = None,
    p_adj_max: float = Query(1.0, description="Max adjusted p-value (BH) filter"),
    limit: int = Query(200, ge=1, le=5000),
    offset: int = Query(0, ge=0, le=100_000),
    sort: bool = Query(True, description="Return rows ranked by p_adj_bh ascending. Set to false for raw file order."),
):
    """List motif-pair results for a task.

    Default sort=true returns the most significant ``limit`` rows
    (lowest p_adj_bh first). The previous behaviour — first ``limit``
    rows in file order — silently misled callers like TaskQuickLook,
    which advertised "Top 10 significant pairs" but actually showed
    "first 10 rows alphabetically" because the source file is sorted by
    motif1/motif2, not by p-value.
    """
    output_file = _find_output_file(task_id)

    try:
        total_matched, results = _select_rows(
            output_file, output_file.stat().st_mtime_ns, cluster, p_adj_max, limit, offset, sort)
        return {
            "task_id": task_id,
            "total_matched": total_matched,
            "offset": offset,
            "limit": limit,
            "sorted_by_p_adj_bh": sort,
            "results": results,
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to parse results: {str(e)}")


@router.get("/{task_id}/summary", response_model=ResultSummaryResponse)
def get_result_summary(task_id: str):
    output_file = _find_output_file(task_id)

    try:
        return {"task_id": task_id, **_summarize(output_file, output_file.stat().st_mtime_ns)}
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to parse results: {str(e)}")


@router.get("/{task_id}/genes-used", response_model=GenesUsedResponse)
async def get_genes_used(task_id: str):
    result_dir = config.RESULT_DIR / task_id

    # Prefer the new layout; fall back to flat for legacy tasks.
    pairing_dir = result_dir / "pairing"
    base = pairing_dir if pairing_dir.exists() else result_dir
    genes_used_file = base / "genes_used_PMET.txt"
    genes_not_found_file = base / "genes_not_found.txt"

    result = {
        "task_id": task_id,
        "genes_used": [],
        "genes_not_found": [],
    }

    if genes_used_file.exists():
        result["genes_used"] = [g for g in genes_used_file.read_text().strip().split("\n") if g]

    if genes_not_found_file.exists():
        result["genes_not_found"] = [g for g in genes_not_found_file.read_text().strip().split("\n") if g]

    return result


def pair_genes(path: Path, cluster: str, a: str, b: str) -> list[str]:
    """The genes of one cluster that have both motifs, as the result file lists them."""
    for _, row in _read_rows(path):
        if len(row) > 10 and row[0] == cluster and {row[1], row[2]} == {a, b}:
            return [g for g in row[10].split(";") if g]
    raise HTTPException(status_code=404, detail="This motif pair is not in the result")


def sites_response(index_dir: Path, path: Path, cluster: str, a: str, b: str) -> dict:
    if not (index_dir / "fimohits").is_dir():
        raise HTTPException(status_code=404, detail="The index of this result is not on the server")
    genes = pair_genes(path, cluster, a, b)
    try:
        return site_service.sites(index_dir, a, b, genes)
    except FileNotFoundError as error:
        raise HTTPException(status_code=404, detail=str(error)) from error


def _task_index_dir(task_id: str) -> Path:
    """A built-in index for a task that used one, otherwise the index the task built."""
    task_file = config.TASKS_DIR / f"{task_id}.json"
    meta = json.loads(task_file.read_text()) if task_file.is_file() else {}
    premade = meta.get("premade_index")
    if premade:
        return (config.PROJECT_ROOT / premade).resolve()
    return config.RESULT_DIR / task_id / "indexing"


@router.get("/{task_id}/sites", response_model=SitesResponse)
def get_task_sites(task_id: str, cluster: str, a: str, b: str):
    """Where motifs a and b sit in the promoters of the cluster's genes that have both,
    and how far apart, against the genome."""
    return sites_response(_task_index_dir(task_id), _find_output_file(task_id), cluster, a, b)
