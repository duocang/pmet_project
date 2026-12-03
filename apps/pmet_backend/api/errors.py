"""One error shape for the whole API: ``{"detail": str, "errors"?: [...]}``."""

from fastapi import Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from .models.common import ErrorResponse, FieldError

ERROR_RESPONSES = {
    422: {"model": ErrorResponse},
    "4XX": {"model": ErrorResponse},
}


async def validation_error_handler(_: Request, exc: RequestValidationError) -> JSONResponse:
    errors = []
    for item in exc.errors():
        # loc starts with the source ("body", "query", ...); the rest is the field.
        field = ".".join(str(part) for part in item["loc"][1:])
        errors.append(FieldError(field=field, message=item["msg"].removeprefix("Value error, ")))
    detail = "; ".join(f"{e.field}: {e.message}" if e.field else e.message for e in errors)
    body = ErrorResponse(detail=detail or "Invalid request", errors=errors)
    return JSONResponse(status_code=422, content=body.model_dump())
