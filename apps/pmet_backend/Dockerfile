# The engines are built in their own stage, so neither the Rust toolchain nor
# the build tree ends up in the image. Only sources are copied: a target/
# directory from the host would be useless here.
FROM rust:1-slim-bookworm AS engines
WORKDIR /src
COPY core/Cargo.toml core/Cargo.lock ./
COPY core/common/ common/
COPY core/indexing/ indexing/
COPY core/pairing/ pairing/
RUN cargo build --release --locked

FROM python:3.11-slim

WORKDIR /app

# For the container health check.
RUN apt-get update && apt-get install -y --no-install-recommends curl && rm -rf /var/lib/apt/lists/*

# Install Python dependencies
# Build context is the repo root; backend lives at apps/pmet_backend/.
COPY apps/pmet_backend/requirements.lock .
RUN pip install --no-cache-dir -r requirements.lock

# PMET binaries, at the path config.PMET_SCRIPTS_DIR/build resolves to.
COPY --from=engines /src/target/release/pmet_index /src/target/release/pmet_pairing /app/build/

# Copy application code. data/ is excluded via .dockerignore and mounted
# at runtime from the host (GB-scale).
COPY apps/pmet_backend/ ./pmet_backend/
COPY scripts/ ./scripts/

# Mountpoint for results — host's <repo>/results/app/ binds onto /app/results
# at runtime. The mkdir lets the container start even when the mount is empty.
RUN mkdir -p results results/tasks

EXPOSE 8000

CMD ["uvicorn", "pmet_backend.api.main:app", "--host", "0.0.0.0", "--port", "8000"]
