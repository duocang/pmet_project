from typing import Optional

from pydantic import BaseModel, ConfigDict

from .base import ResponseModel


class IndexingFixedParams(BaseModel):
    """Parameters a pre-computed index was built with. The metadata file is
    operator-edited, so unknown keys pass through."""

    model_config = ConfigDict(extra="allow")

    promoter_length: Optional[int] = None
    promoter_num: Optional[int] = None
    max_match: Optional[int] = None
    fimo_threshold: Optional[float] = None
    ic_threshold: Optional[int] = None
    utr5: Optional[str] = None
    promoters_overlap: Optional[str] = None


class IndexingEntry(BaseModel):
    value: str
    species: str
    motif_db: str
    label: str
    fixed_params: IndexingFixedParams


class IndexingListResponse(BaseModel):
    entries: list[IndexingEntry]


class GenomeCatalogEntry(ResponseModel):
    name: str
    humanized: str
    description: Optional[str] = None
    genome_name: Optional[str] = None
    genome_link: Optional[str] = None
    annotation_name: Optional[str] = None
    annotation_link: Optional[str] = None


class GenomeCatalogResponse(ResponseModel):
    species: list[GenomeCatalogEntry]


class LocalFile(ResponseModel):
    filename: str
    size_bytes: int


class MotifDbCatalogEntry(ResponseModel):
    name: str
    humanized: str
    source_link: Optional[str] = None
    local_file: Optional[LocalFile] = None


class MotifDbCatalogResponse(ResponseModel):
    databases: list[MotifDbCatalogEntry]


class SpeciesDetail(GenomeCatalogEntry):
    gene_count: int
    gene_sample: list[str]


class SpeciesDetailResponse(ResponseModel):
    species: SpeciesDetail


class MotifDbDetail(ResponseModel):
    name: str
    humanized: str
    source_link: Optional[str] = None
    motif_count: int
    motif_sample: list[str]


class MotifDbDetailResponse(ResponseModel):
    motif_db: MotifDbDetail
