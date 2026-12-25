.PHONY: install wasm bench preset-hashes preset-fixtures test test-go test-go-local test-go-race test-go-native test-go-cover test-wasm test-scripts test-browser test-webkit test-durations race-durations verification-report schedule-report check-durations verify-plan verify-change verification-reuse verification-observations verification-replay ci-failure typecheck vet format format-check build dev dev-lan preview preview-lan check pre-pr clean share-card thumbnails

install:
	npm ci
wasm:
	npm run wasm
# Go tests run in two passes: under race detection, and natively, without
# coverage instrumentation, which nothing read and which made the native
# pass 1.09 to 1.21 times as long (#886, #887).
# CI runs both passes in shards beside `check`: RACE_SHARD=k/n and
# NATIVE_SHARD=k/n run the kth of n, packed by recorded test durations
# (scripts/go-race.mjs), and SKIP_RACE=1 and SKIP_NATIVE=1 leave them out of
# `check`. Locally both passes run from one pool, each packed into one shard
# per default slot (about three quarters of the CPUs, at most one per 4 GiB).
# GO_JOBS changes active concurrency without repartitioning tests (#845).
# GO_PACKAGES="engine engine/newton" runs only those packages, both passes,
# as make verify-change does for the packages its plan selects (#880).
# The race pass leaves out the targets scripts/go-race-exempt.json records,
# once scripts/raceguard proves from the source that race detection could
# find nothing in them; the native pass runs every target (#888). The guard
# checks the whole record, with GO_PACKAGES too (#919).
test-go: $(if $(SKIP_RACE)$(SKIP_NATIVE),$(if $(SKIP_RACE),,test-go-race) $(if $(SKIP_NATIVE),,test-go-native),test-go-local)
test-go-local:
	node scripts/go-race.mjs --local $(if $(GO_JOBS),--jobs $(GO_JOBS)) $(if $(GO_PACKAGES),--packages "$(GO_PACKAGES)")
# Each pass alone, unsharded: the physical corpus can take over 20 minutes.
# The race pass goes through scripts/go-race.mjs either way, so it keeps the
# guard's exemptions; plain `go test -race ./...` runs every heavy build.
test-go-race:
	node scripts/go-race.mjs $(or $(RACE_SHARD),1/1)
test-go-native:
	$(if $(NATIVE_SHARD),node scripts/go-race.mjs --native $(NATIVE_SHARD),go test -timeout 20m ./...)
# Coverage on request, which no routine pass measures: each package's share
# of statements its tests run, for the whole module, GO_PACKAGES="engine
# physical", or one CI shard's native share (COVER_SHARD=k/n, which takes
# precedence over GO_PACKAGES). SKIP_COVER, which once left the native
# pass out of `check`, is retired: use SKIP_NATIVE.
test-go-cover:
	$(if $(COVER_SHARD),node scripts/go-race.mjs --native --cover $(COVER_SHARD),go test -cover -timeout 20m $(if $(GO_PACKAGES),$(addprefix ./,$(GO_PACKAGES)),./...))
test-wasm: $(if $(SKIP_WASM),,wasm)
	node --import ./scripts/refuse-unread.mjs --test scripts/preset-hashes.test.mjs
	node --import ./scripts/refuse-unread.mjs scripts/test-wasm.mjs
	node --import ./scripts/refuse-unread.mjs scripts/test-dev-worker.mjs
# Tests of the project scripts that need no engine. SCRIPT_TESTS="<file>..."
# runs only those, as make verify-change does for the ones its plan selects. A
# test that reads a file the planner says no check reads fails (#943).
test-scripts:
	node --import ./scripts/refuse-unread.mjs --test $(or $(SCRIPT_TESTS),scripts/verify-change.test.mjs scripts/verify-reuse.test.mjs scripts/test-durations.test.mjs scripts/go-race.test.mjs scripts/race-record.test.mjs scripts/go-race-durations.test.mjs scripts/pre-pr.test.mjs scripts/ci-failure.test.mjs scripts/apt-cutoff.test.mjs scripts/precompressed-preview.test.mjs scripts/webkit-relevance.test.mjs scripts/rerun-unacquired.test.mjs scripts/verification-cost.test.mjs scripts/verification-report.test.mjs scripts/check-durations.test.mjs scripts/verify-plan.test.mjs scripts/verify-observe.test.mjs)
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
# SKIP_BUILD=1 reuses a build already current, as pre-pr does. The
# TEST_FILES environment variable ("a.spec.ts b.spec.ts") runs only those
# spec files, matched by exact name (playwright.config.ts).
test-browser: $(if $(SKIP_BUILD),,build)
	npx playwright test $(if $(REPORTER),--reporter=$(REPORTER))
test-webkit: $(if $(SKIP_BUILD),,build)
	WEBKIT=1 npx playwright test --project=webkit $(if $(LOCAL_WEBKIT_JOBS),--fully-parallel --workers=$(LOCAL_WEBKIT_JOBS)) $(if $(REPORTER),--reporter=$(REPORTER))
# Lists a CI run's failed tests as occurrence lines for an issue, with the
# issues that already mention each test (docs/contributing.md, Recording
# failures and bugs).
ci-failure:
	@test -n "$(RUN)" || { echo 'usage: make ci-failure RUN=<CI run id>'; exit 2; }
	@node scripts/ci-failure.mjs $(RUN)
# What verification cost and where the wait went: pull request timelines
# (PR="867 865"), a range of run numbers (RUNS=1245-1300), or more through
# ARGS (docs/contributing.md, Verification cost). Read-only; needs `gh`.
verification-report:
	@node scripts/verification-report.mjs $(if $(PR),--pr "$(PR)") $(if $(RUNS),--runs $(RUNS)) $(ARGS)
# The checks a change could need and why: the working tree (committed,
# staged, unstaged and untracked work) against its merge base with
# origin/main, or ARGS="--head <rev>", "--add <unit> --reason <why> --role
# reviewer" or "--check <plan.json>" (docs/contributing.md, Verification
# plan). Reads only Git.
verify-plan:
	@node scripts/verify-plan.mjs $(ARGS)
# The local verification of a change (AGENTS.md, Verification; #880): plans
# the working tree and runs what the plan selects, or make pre-pr when it
# expands to the full suite, make check-durations for durations alone and
# nothing for Markdown alone. Writes a record and the PR's verification
# section under .verification/verify-change. ARGS="--dry-run" only shows
# the route; "--plan <plan.json>" runs a saved, widened plan of this tree.
# On a broad change it leaves the Chromium spec files pending in the pull
# request's CI, owed by the reviewer's run (#930); "--local" runs them here.
# "--role reviewer" leaves out the Chromium spec files CI has proved on
# this exact tree (#920), with "--local" to run those too and "--wait
# <minutes>" to set the wait for CI. "--recheck", before a merge, asks
# whether they still hold and Verify is green.
verify-change:
	@node scripts/verify-change.mjs $(ARGS)
# What a past run (RUN=<id>) would have proved for the tree checked out
# here, at its end or ARGS="--at <UTC time>": how make verify-change
# ARGS="--role reviewer" reads CI, credited to nothing (#920). Needs `gh`.
verification-reuse:
	@test -n "$(RUN)" || { echo 'usage: make verification-reuse RUN=<run id> [ARGS="--at <UTC time>"]'; exit 2; }
	@node scripts/verify-reuse.mjs --run $(RUN) $(ARGS)
# Pull request runs' comparisons of their plan with every test's outcome,
# as a compact summary: RUNS=1400-1500, PR=<n>, or ARGS="--days 14";
# --summary FILE, --merge FILE, --from-summary FILE, --from-branch
# verification-evidence, --publish verification-evidence. Needs `gh`.
verification-observations:
	@node scripts/verify-observe.mjs collect $(if $(RUNS),--runs $(RUNS)) $(if $(PR),--pr $(PR)) $(ARGS)
# Compares a plan made now (PLAN=plan.json) with a past run (RUN=<id>,
# ATTEMPT=<n>): the recovery for a run without a plan of its own. OUT=FILE
# keeps the observation; ARGS="--publish verification-evidence" records it.
verification-replay:
	@test -n "$(RUN)" -a -n "$(PLAN)" || { echo 'usage: make verification-replay RUN=<run id> PLAN=<plan.json> [ATTEMPT=n] [OUT=file]'; exit 2; }
	@node scripts/verify-observe.mjs replay --run $(RUN) --plan $(PLAN) $(if $(ATTEMPT),--attempt $(ATTEMPT)) $(if $(OUT),--out $(OUT)) $(ARGS)
# Whether the shard schedules need attention, from the latest comparable
# runs or RUN="<id>..." (docs/contributing.md, Schedule maintenance).
schedule-report:
	@node scripts/verification-report.mjs schedule $(if $(RUN),--run "$(RUN)") $(ARGS)
# The whole local gate of a standalone pull request that only refreshes the
# durations: its change against BASE (origin/main) and the files' contents
# (docs/contributing.md, Schedule maintenance).
check-durations:
	@node scripts/check-durations.mjs $(if $(BASE),--base $(BASE))
# Records each spec file's mean duration over CI runs' timing reports, which
# CI's Chromium shards are packed by (tests/shards.ts). For maintenance
# when make schedule-report calls for it, not after each new spec file.
test-durations:
	@test -n "$(RUN)" || { echo 'usage: make test-durations RUN="<CI run id>..."'; exit 2; }
	@dir=$$(mktemp -d) && for run in $(RUN); do \
		gh run download $$run -p 'chromium-test-timings-*' -D "$$dir/$$run" || { rm -rf "$$dir"; exit 1; }; \
	done && node scripts/test-durations.mjs $(addprefix "$$dir"/,$(RUN)); status=$$?; rm -rf "$$dir"; exit $$status
# Records each Go test's mean race-pass duration over CI runs' timing
# records, which CI's race shards are packed by (scripts/go-race.mjs). For
# maintenance when make schedule-report calls for it.
race-durations:
	@test -n "$(RUN)" || { echo 'usage: make race-durations RUN="<CI run id>..."'; exit 2; }
	@dir=$$(mktemp -d) && for run in $(RUN); do \
		gh run download $$run -p 'race-test-timings-*' -D "$$dir/$$run" || { rm -rf "$$dir"; exit 1; }; \
	done && node scripts/go-race-durations.mjs $(addprefix "$$dir"/,$(RUN)); status=$$?; rm -rf "$$dir"; exit $$status
build:
	npm run $(if $(SKIP_WASM),build:site,build)
share-card: build
	node scripts/build-share-card.mjs
check: format-check vet test build
# The deliberate full local run (AGENTS.md, Verification), which make
# verify-change takes when a plan expands to the full suite (#880):
# Scripts, vet, formatting, types, Go and build can overlap. The build
# supplies WASM and thumbnails. Each browser suite runs alone (#845).
# The browser suites rebuild only when thumbnails rewrote web/examples, and
# regenerated thumbnails must be committed.
# WebKit runs where CI runs it, on macOS: Safari's encoder and VideoFrame
# behavior exist only there, so elsewhere it is left to CI's webkit job.
pre-pr:
	@node scripts/pre-pr.mjs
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
thumbnails: $(if $(SKIP_BUILD),,build)
	node scripts/build-thumbnails.mjs
# Rewrites the engines' copies of the 2D and 3D presets that their Go tests read.
preset-fixtures:
	node scripts/preset-fixtures.mjs
