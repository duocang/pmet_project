# Tests

| Command | What it covers |
| --- | --- |
| `make test-core` | Rust unit tests of the engines (`core/`) |
| `make test-oracle` | both engines against golden outputs and bad input ([oracle/](oracle/README.md)) |
| `make test-unit` | `backend/`, `pipeline/`, `deploy/` and the frontend TypeScript tests |
| `make test-e2e` | real workflows on demo inputs against recorded checksums (`e2e/`) |
| `make test-e2e-full` | the same plus TAIR10 promoter and element runs |
| `make test-browser` | Playwright, needs a running stack and `PMET_E2E_ADMIN_TOKEN` |
| `make test` | core, unit and the demo end-to-end runs |

A new test is a `test_<subject>.py` or `.sh` file in the matching folder; `tests/run.sh` picks it up. Shared reference data lives in `fixtures/`.

Intentional result changes: `python3 tests/e2e/run.py --full --update`, then review the diff of `e2e/expected.json`. API response changes: see [docs/api-contract.md](../docs/api-contract.md).
