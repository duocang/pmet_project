# PMET. `make help` lists the targets.
ROOT    := $(abspath $(dir $(lastword $(MAKEFILE_LIST))))
BUILD   ?= $(ROOT)/build
COMPOSE := docker compose -f deploy/compose.yml -f deploy/compose.dev.yml
CARGO   ?= cargo
PYTHON  := $(shell [ -x /tmp/pmet_test_venv/bin/python ] && echo /tmp/pmet_test_venv/bin/python || echo python3)

.PHONY: help build test-oracle clean clean-results fetch-data \
        test test-core test-unit test-e2e test-e2e-full test-browser \
        api-types api-types-check \
        up down ps logs rebuild rebuild-frontend rebuild-backend restart-worker restart-nginx \
        deploy admin-token destroy _idle

help:
	@echo "Command line"
	@echo "  build              compile the engines into build/ (needs Rust: cargo on PATH)"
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
	@echo "  deploy             on a server: pull the prebuilt images and restart"
	@echo "  admin-token        create the token for the /admin page, if missing"
	@echo "  destroy            stop the stack, delete its volumes and results/app"
	@echo "Tests (tests/README.md)"
	@echo "  test               test-core + test-unit + test-e2e"
	@echo "  test-oracle        golden outputs and bad-input checks of both engines"
	@echo "  test-e2e-full      adds the TAIR10 runs"
	@echo "  test-browser       Playwright against a running stack"
	@echo "  api-types          regenerate the frontend's API types"

# ---- command line -------------------------------------------------------------

build: _cargo
	@$(CARGO) build --release --locked --manifest-path $(ROOT)/core/Cargo.toml --target-dir $(BUILD)/cargo
	@cp $(BUILD)/cargo/release/pmet_index $(BUILD)/cargo/release/pmet_pair $(BUILD)/

_cargo:
	@command -v $(CARGO) >/dev/null || { echo "cargo not found: install Rust (https://rustup.rs) and put it on PATH"; exit 1; }

clean:
	@rm -rf "$(ROOT)/build"

clean-results:
	@rm -rf "$(ROOT)/results/cli" "$(ROOT)/results/tests"

fetch-data:
	@bash scripts/fetch_data.sh

# ---- tests --------------------------------------------------------------------

test: test-core test-unit test-e2e

test-core: _cargo
	@$(CARGO) test --release --locked --quiet --manifest-path $(ROOT)/core/Cargo.toml --target-dir $(BUILD)/cargo

test-unit: build
	@bash tests/run.sh

# Golden outputs pinned by the independent reference implementations.
test-oracle: build
	@$(PYTHON) tests/oracle/check.py $(BUILD)/pmet_index
	@$(PYTHON) tests/oracle/check_pairing.py $(BUILD)/pmet_pair
	@$(PYTHON) tests/oracle/check_errors.py indexer $(BUILD)/pmet_index
	@$(PYTHON) tests/oracle/check_errors.py pairing $(BUILD)/pmet_pair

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
	@bash deploy/migrate.sh
	@[ -s deploy/state/admin_token.txt ] || echo "note: no admin token (make admin-token); /admin is disabled"
	@grep -qs "^SMTP_HOST=.*[a-z0-9]" deploy/.env || echo "note: no SMTP settings in deploy/.env (see .env.example); no result emails"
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
	@bash deploy/migrate.sh
	$(COMPOSE) up -d --build

rebuild-frontend:
	$(COMPOSE) up -d --build frontend

rebuild-backend: _idle
	@bash deploy/migrate.sh
	$(COMPOSE) up -d --build api worker liveness-watchdog

# The watchdog shares the worker's processes and stops with it.
restart-worker: _idle
	$(COMPOSE) restart worker
	$(COMPOSE) restart liveness-watchdog

restart-nginx:
	$(COMPOSE) restart nginx

# Production: prebuilt images (deploy/compose.yml), nothing is compiled.
deploy:
	@bash deploy/deploy.sh

admin-token:
	@bash deploy/migrate.sh; f=deploy/state/admin_token.txt; \
	if [ -s $$f ]; then echo "$$f already exists"; \
	else (umask 077 && openssl rand -hex 32 > $$f) && echo "wrote $$f; paste its contents at /admin/login"; fi

destroy: _idle
	$(COMPOSE) down -v
	@rm -rf "$(ROOT)/results/app"
