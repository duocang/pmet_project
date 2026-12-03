import os

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from contextlib import asynccontextmanager

from .routes import tasks, files, results, demo, indexing, admin, admin_stats, admin_tasks
from ..config import config
from .admin_sessions import SessionStoreUnavailable
from .errors import ERROR_RESPONSES, validation_error_handler

@asynccontextmanager
async def lifespan(app: FastAPI):
    # Startup
    config.RESULT_DIR.mkdir(parents=True, exist_ok=True)
    config.TASKS_DIR.mkdir(parents=True, exist_ok=True)
    yield
    # Shutdown
    pass

def cors_origins() -> list[str]:
    """Origins allowed to call the API with cookies. Empty (the default) means
    same-origin only, which is how nginx serves the app."""
    raw = os.environ.get("PMET_CORS_ORIGINS", "")
    return [origin.strip() for origin in raw.split(",") if origin.strip()]


async def session_store_error_handler(_: Request, exc: SessionStoreUnavailable) -> JSONResponse:
    print(f"admin session store unavailable: {exc}", flush=True)
    return JSONResponse(status_code=503, content={"detail": "Session store unavailable"})


def create_app() -> FastAPI:
    application = FastAPI(
        title="PMET API",
        description="Paired Motif Enrichment Tool - Task Submission and Management API",
        version="1.0.0",
        lifespan=lifespan,
        responses=ERROR_RESPONSES,
        docs_url="/api/docs",
        redoc_url="/api/redoc",
        openapi_url="/api/openapi.json",
    )
    origins = cors_origins()
    if origins:
        application.add_middleware(
            CORSMiddleware,
            allow_origins=origins,
            allow_credentials=True,
            allow_methods=["*"],
            allow_headers=["*"],
        )
    application.add_exception_handler(RequestValidationError, validation_error_handler)
    application.add_exception_handler(SessionStoreUnavailable, session_store_error_handler)
    for module in (tasks, files, results, demo, indexing, admin, admin_stats, admin_tasks):
        application.include_router(module.router, prefix="/api")

    @application.get("/", include_in_schema=False)
    async def root():
        return {"name": "PMET API", "version": "1.0.0", "docs": "/api/docs"}

    @application.get("/health", include_in_schema=False)
    async def health():
        return {"status": "healthy"}

    return application


app = create_app()
