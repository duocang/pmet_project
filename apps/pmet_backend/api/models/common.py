from typing import Optional

from pydantic import BaseModel

from .base import ResponseModel


class FieldError(BaseModel):
    field: str
    message: str


class ErrorResponse(BaseModel):
    """Body of every non-2xx response."""

    detail: str
    errors: Optional[list[FieldError]] = None


class OkResponse(ResponseModel):
    ok: bool
