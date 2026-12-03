from typing import Optional

from pydantic import BaseModel

from .base import ResponseModel


class UploadSessionResponse(ResponseModel):
    session_id: str
    session_token: str
    expires_in: int


class UploadResponse(ResponseModel):
    filename: str
    path: str
    size: int


class FilePreviewResponse(ResponseModel):
    filename: str
    size_bytes: int
    content: str
    truncated: bool
    line_count: Optional[int] = None


class DeleteUploadResponse(BaseModel):
    deleted: str
    # Present only when the file was already gone.
    noop: Optional[bool] = None
