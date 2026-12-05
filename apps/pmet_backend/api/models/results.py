from .base import ResponseModel


class MotifPairRow(ResponseModel):
    cluster: str
    motif1: str
    motif2: str
    gene_num: int
    total_genes: int
    cluster_genes: int
    p_value: float
    p_adj_bh: float
    p_adj_bonf: float
    p_adj_global: float
    genes: list[str]


class ResultRowsResponse(ResponseModel):
    task_id: str
    total_matched: int
    offset: int
    limit: int
    sorted_by_p_adj_bh: bool
    results: list[MotifPairRow]


class ClusterCount(ResponseModel):
    name: str
    count: int


class Histogram(ResponseModel):
    bin_edges: list[float]
    counts: list[int]


class ResultSummaryResponse(ResponseModel):
    task_id: str
    total_pairs: int
    num_clusters: int
    clusters: list[ClusterCount]
    num_unique_motifs: int
    significant_pairs_005: int
    histogram: Histogram


class GenesUsedResponse(ResponseModel):
    task_id: str
    genes_used: list[str]
    genes_not_found: list[str]


class Site(ResponseModel):
    start: int
    stop: int
    strand: str
    p: float


class GeneSites(ResponseModel):
    gene: str
    length: int
    a: list[Site]
    b: list[Site]


class Spacing(ResponseModel):
    """Shares of hit pairs by how far b sits from a, in bins of `bin` bp from -span to +span."""
    bin: int
    span: int
    genes: list[float]
    pairs: int
    background: list[float]
    background_pairs: int
    background_genes: int


class SitesResponse(ResponseModel):
    a: str
    b: str
    genes: list[GeneSites]
    spacing: Spacing
