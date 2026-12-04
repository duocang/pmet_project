# PMET. `make help` lists the targets.
ROOT    := $(abspath $(dir $(lastword $(MAKEFILE_LIST))))
BUILD   ?= $(ROOT)/build
CMAKE   ?= cmake
COMPOSE := docker compose -f deploy/docker-compose.yml
CARGO   ?= cargo
PYTHON  := $(shell [ -x /tmp/pmet_test_venv/bin/python ] && echo /tmp/pmet_test_venv/bin/python || echo python3)

.PHONY: help build build-rust test-oracle test-oracle-rust clean clean-results fetch-data \
        test test-core test-pairing test-indexing test-unit test-e2e test-e2e-full test-browser \
        api-types api-types-check \
        up down ps logs rebuild rebuild-frontend rebuild-backend restart-worker restart-nginx \
        admin-token destroy _idle

help:
	@echo "Command line"
	@echo "  build              compile the engines into build/"
	@echo "  build-rust         compile the Rust engines into build/ (CARGO=path/to/cargo)"
	@echo "  fetch-data         download TAIR10 and the pre-computed indexes (~16 GB)"
	@echo "  clean              remove build/"
	@echo "  clean-results      remove results/cli and results/tests"
	@echo "Web application (docker, http://localhost:5960)"
	@echo "  up / down          build and start / stop the stack"
	@echo "  ps / logs          status / follow logs"
	@echo "  rebuild            rebuild every image and restart"
	@echo "  rebuild-frontend   after editing apps/pmet_frontend"
	@echo "  rebuild-backend    after editing core/, the Dockerfile or requirements.lock"
	@echo "  restart-worker     after editing worker or service code"
	@echo "  restart-nginx      after editing deploy/nginx/nginx.conf"
	@echo "  admin-token        create deploy/configure/admin_token.txt if missing"
	@echo "  destroy            stop the stack, delete its volumes and results/app"
	@echo "Tests (tests/README.md)"
	@echo "  test               test-core + test-unit + test-e2e"
	@echo "  test-oracle        golden outputs, C and C++ engines (test-oracle-rust: Rust)"
	@echo "  test-e2e-full      adds the TAIR10 runs"
	@echo "  test-browser       Playwright against a running stack"
	@echo "  api-types          regenerate the frontend's API types"

# ---- command line -------------------------------------------------------------

build:
	@for part in indexing indexing_lean pairing; do \
		$(CMAKE) -S $(ROOT)/core/$$part -B $(BUILD)/cmake/$$part -DCMAKE_BUILD_TYPE=Release \
			-DCMAKE_RUNTIME_OUTPUT_DIRECTORY=$(BUILD) && \
		$(CMAKE) --build $(BUILD)/cmake/$$part --parallel || exit 1; \
	done

build-rust:
	@for part in indexing_rs pairing_rs; do \
		$(CARGO) build --release --manifest-path $(ROOT)/core/$$part/Cargo.toml || exit 1; \
	done
	@mkdir -p $(BUILD)
	@cp $(ROOT)/core/indexing_rs/target/release/pmet_index $(ROOT)/core/pairing_rs/target/release/pmet_pairing $(BUILD)/

clean:
	@rm -rf "$(ROOT)/build"

clean-results:
	@rm -rf "$(ROOT)/results/cli" "$(ROOT)/results/tests"

fetch-data:
	@bash scripts/fetch_data.sh

# ---- tests --------------------------------------------------------------------

test: test-core test-unit test-e2e

test-core: test-pairing test-indexing

test-pairing test-indexing: test-%:
	@$(CMAKE) -S $(ROOT)/core/$* -B $(BUILD)/cmake/$*-tests -DCMAKE_BUILD_TYPE=Release \
		-DPMET_BUILD_TESTS=ON -DCMAKE_RUNTIME_OUTPUT_DIRECTORY=$(BUILD)
	@$(CMAKE) --build $(BUILD)/cmake/$*-tests --target test_$* --parallel
	@$(BUILD)/test_$*

test-unit:
	@bash tests/run.sh

# Golden outputs pinned by the independent reference implementations.
test-oracle: build
	@$(PYTHON) tests/oracle/check.py $(BUILD)/indexing_fimo_fused
	@$(PYTHON) tests/oracle/check.py $(BUILD)/pmet_index_c
	@$(PYTHON) tests/oracle/check_pairing.py $(BUILD)/pairing_parallel
	@$(PYTHON) tests/oracle/check_errors.py indexer $(BUILD)/indexing_fimo_fused --vendored
	@$(PYTHON) tests/oracle/check_errors.py indexer $(BUILD)/pmet_index_c
	@$(PYTHON) tests/oracle/check_errors.py pairing $(BUILD)/pairing_parallel

test-oracle-rust: build build-rust
	@cargo_tests() { $(CARGO) test --release --quiet --manifest-path $(ROOT)/core/$$1/Cargo.toml; }; \
		cargo_tests indexing_rs && cargo_tests pairing_rs
	@$(PYTHON) tests/oracle/check.py $(BUILD)/pmet_index
	@$(PYTHON) tests/oracle/check_pairing.py $(BUILD)/pmet_pairing
	@$(PYTHON) tests/oracle/check_errors.py indexer $(BUILD)/pmet_index
	@$(PYTHON) tests/oracle/check_errors.py pairing $(BUILD)/pmet_pairing

test-e2e: build
	@$(PYTHON) tests/e2e/run.py

test-e2e-full: build
	@$(PYTHON) tests/e2e/run.py --full

test-browser:
	@cd apps/pmet_frontend && npm run test:e2e

api-types:
	@$(PYTHON) scripts/dev/export_openapi.py
	@cd apps/pmet_frontend && npm run -s gen:api

# CI guard: fails when the committed contract no longer matches the code.
api-types-check: api-types
	@git diff --exit-code -- apps/pmet_frontend/lib/api/openapi.json apps/pmet_frontend/lib/api/schema.d.ts \
		|| { echo "API contract is stale: run 'make api-types' and commit the result"; exit 1; }

# ---- web application ----------------------------------------------------------

up:
	@[ -s deploy/configure/admin_token.txt ] || echo "note: no admin token (make admin-token); /admin is disabled"
	@[ -s deploy/configure/email_credential.txt ] || echo "note: no email_credential.txt; no result emails"
	$(COMPOSE) up -d --build
	@echo "PMET: http://localhost:5960"

down:
	$(COMPOSE) down

ps:
	$(COMPOSE) ps

logs:
	$(COMPOSE) logs -f

# Rebuilding kills the worker, and a task it was running stays "running".
_idle:
	@n=$$(grep -l '"status": "running"' results/app/tasks/*.json 2>/dev/null | wc -l | tr -d ' '); \
	if [ "$$n" -gt 0 ] && [ -z "$$FORCE" ]; then \
		echo "$$n task(s) running; wait for them or pass FORCE=1"; exit 1; fi

rebuild: _idle
	$(COMPOSE) up -d --build

rebuild-frontend:
	$(COMPOSE) up -d --build frontend

rebuild-backend: _idle
	$(COMPOSE) up -d --build api worker liveness-watchdog

restart-worker: _idle
	$(COMPOSE) restart worker

restart-nginx:
	$(COMPOSE) restart nginx

admin-token:
	@f=deploy/configure/admin_token.txt; \
	if [ -s $$f ]; then echo "$$f already exists"; \
	else openssl rand -hex 32 > $$f && echo "wrote $$f; paste its contents at /admin/login"; fi

destroy: _idle
	$(COMPOSE) down -v
	@rm -rf "$(ROOT)/results/app"
