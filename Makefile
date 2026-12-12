.PHONY: install wasm bench preset-hashes preset-fixtures test test-go test-go-race test-go-cover test-wasm test-scripts test-browser test-webkit test-durations race-durations ci-failure typecheck vet format format-check build dev dev-lan preview preview-lan check pre-pr clean share-card thumbnails

install:
	npm ci
wasm:
	npm run wasm
# Race detection forces atomic coverage counters. Instrumenting those counter
# accesses under -race makes the numerical suites much slower than
# running race detection and coverage separately. Both passes run every test.
# CI runs both passes in shards beside `check`: RACE_SHARD=k/n and
# COVER_SHARD=k/n run the kth of n, packed by recorded test durations
# (scripts/go-race.mjs), and SKIP_RACE=1 and SKIP_COVER=1 leave them out of
# `check`.
test-go: $(if $(SKIP_RACE),,test-go-race) $(if $(SKIP_COVER),,test-go-cover)
# The unsharded physical corpus can take over 20 minutes per package.
test-go-race:
	$(if $(RACE_SHARD),node scripts/go-race.mjs $(RACE_SHARD),go test -race -timeout 30m ./...)
test-go-cover:
	$(if $(COVER_SHARD),node scripts/go-race.mjs --native $(COVER_SHARD),go test -cover -timeout 20m ./...)
test-wasm: wasm
	node --test scripts/preset-hashes.test.mjs
	node scripts/test-wasm.mjs
	node scripts/test-dev-worker.mjs
# Tests of the project scripts that need no engine.
test-scripts:
	node --test scripts/test-durations.test.mjs scripts/go-race.test.mjs scripts/go-race-durations.test.mjs scripts/ci-failure.test.mjs scripts/apt-cutoff.test.mjs scripts/precompressed-preview.test.mjs scripts/webkit-relevance.test.mjs scripts/rerun-unacquired.test.mjs
# Times large implicit surfaces and curve meshes; ARGS="--compare <site or directory>" adds another engine.
bench: wasm
	node scripts/bench-spatial.mjs $(ARGS)
# Hashes and times every preset in all three notebooks; ARGS="--compare <site or directory>" shows any that another engine draws differently.
preset-hashes: wasm
	node scripts/preset-hashes.mjs $(ARGS)
typecheck:
	npx tsc --noEmit
vet:
	go vet ./...
	GOOS=js GOARCH=wasm go vet ./cmd/wasm
format:
	gofmt -w engine engine3 engine4 cmd
	npm run format
format-check:
	@files=$$(gofmt -l engine engine3 engine4 cmd); if [ -n "$$files" ]; then printf 'Run gofmt on:\n%s\n' "$$files"; exit 1; fi
	npm run format:check
test: test-go test-wasm test-scripts typecheck
test-browser: build
	npx playwright test
test-webkit: build
	WEBKIT=1 npx playwright test --project=webkit
# Lists a CI run's failed tests as occurrence lines for an issue, with the
# issues that already mention each test (docs/contributing.md, Recording
# failures and bugs).
ci-failure:
	@test -n "$(RUN)" || { echo 'usage: make ci-failure RUN=<CI run id>'; exit 2; }
	@node scripts/ci-failure.mjs $(RUN)
# Records each spec file's mean duration over CI runs' timing reports, which
# CI's Chromium shards are packed by (tests/shards.ts).
test-durations:
	@test -n "$(RUN)" || { echo 'usage: make test-durations RUN="<CI run id>..."'; exit 2; }
	@dir=$$(mktemp -d) && for run in $(RUN); do \
		gh run download $$run -p 'chromium-test-timings-*' -D "$$dir/$$run" || { rm -rf "$$dir"; exit 1; }; \
	done && node scripts/test-durations.mjs $(addprefix "$$dir"/,$(RUN)); status=$$?; rm -rf "$$dir"; exit $$status
# Records each Go test's mean race-pass duration over CI runs' timing
# records, which CI's race shards are packed by (scripts/go-race.mjs).
race-durations:
	@test -n "$(RUN)" || { echo 'usage: make race-durations RUN="<CI run id>..."'; exit 2; }
	@dir=$$(mktemp -d) && for run in $(RUN); do \
		gh run download $$run -p 'race-test-timings-*' -D "$$dir/$$run" || { rm -rf "$$dir"; exit 1; }; \
	done && node scripts/go-race-durations.mjs $(addprefix "$$dir"/,$(RUN)); status=$$?; rm -rf "$$dir"; exit $$status
build:
	npm run build
share-card: build
	node scripts/build-share-card.mjs
check: format-check vet test build
# Everything a pull request needs locally (AGENTS.md, Verification). The
# browser suite rebuilds, since thumbnails rewrites web/examples after its
# build, and regenerated thumbnails must be committed.
# WebKit runs where CI runs it, on macOS: Safari's encoder and VideoFrame
# behavior exist only there, so elsewhere it is left to CI's webkit job.
pre-pr: check thumbnails
	$(MAKE) test-browser
	@if [ "$$(uname -s)" = Darwin ]; then $(MAKE) test-webkit; else echo "pre-pr: WebKit not run on $$(uname -s); CI's webkit job runs it on macOS"; fi
	@dirty=$$(git status --porcelain web/examples); if [ -n "$$dirty" ]; then printf 'Commit the regenerated gallery files:\n%s\n' "$$dirty"; exit 1; fi
	@echo "pre-pr: check, thumbnails and the full Chromium and WebKit browser suites passed"
dev:
	npm run dev
# Reachable from other devices on the local network, such as a phone.
dev-lan:
	npm run dev:lan
preview:
	npm run preview
# Serves the build to other devices on the local network, such as a phone.
preview-lan:
	npm run preview:lan
clean:
	rm -rf dist public/engine.wasm public/engine.wasm.br public/engine.wasm.gz public/wasm_exec.js public/GO-LICENSE.txt public/LICENSE.txt public/THIRD-PARTY-NOTICES.txt
thumbnails: build
	node scripts/build-thumbnails.mjs
# Rewrites the engines' copies of the 2D and 3D presets that their Go tests read.
preset-fixtures:
	node scripts/preset-fixtures.mjs
