# Roadmap — Extensions to Complete the Toolkit

> **Status (v0.3.0):** every item below is `SHIPPED`. The sections are kept as the design record with their acceptance criteria; the tests named in each release's CHANGELOG entry cover them.

This document catalogs planned extensions to the `runproof` toolkit, grouped by theme and ordered by return-on-investment. Each item names the problem it solves, the surface it adds (new tool, new module, new sample), the acceptance criteria, and its dependencies on other items.

Status legend:

- `SHIPPED` — landed in `main`.
- `PLANNED` — designed, not implemented.
- `DEFERRED` — good idea, not on the near-term path.

---

## Priority 0 — Ship-blocking gaps against the original spec

### 0.1 Docker runtime — real isolation `SHIPPED`

**Problem.** `sandbox_create` accepts `runtime: "docker"` today, but the executor still uses host `child_process.spawn`. There is no real filesystem, network, or PID isolation for the "docker" path — it silently degrades to the process runtime.

**Surface.**
- New module: `apps/mcp-server/src/runtime/docker-runtime.ts`.
- Strategy dispatch in `command-executor.ts` and `process-manager.ts` — same tool API, backend swaps by `sb.spec.runtime`.
- Container lifecycle: one long-lived container per sandbox (`docker run -d --name sb_<id> --rm`), commands via `docker exec`.
- Volume mount the workspace read-write, mount `~/.pnpm-store` / `~/.cache/go-build` read-only for cache reuse.

**Acceptance.**
- Integration test that creates a docker sandbox, runs `hostname` inside, and asserts the value is NOT the host's hostname.
- Command policy still enforced pre-exec (regex on the command string) — Docker adds isolation, does not replace policy.
- `sandbox_destroy` guarantees container removal even on process crash (`--rm` + explicit `docker rm -f` fallback).

**Depends on.** Docker daemon available on host. Fallback: return a clear error from `sandbox_create` when Docker is missing, don't silently downgrade.

---

### 0.2 Playwright browser auto-install `SHIPPED`

**Problem.** `browser_run` returns `status: "not_run"` when Chromium isn't installed. The agent can't recover on its own.

**Surface.**
- Lazy install on first `browser_run` call: `npx playwright install chromium` (once, cached).
- Optional dedicated tool `browser_install` for pre-warm.
- Skill reference (`references/e2e-testing.md`) updated to mention this.

**Acceptance.**
- Fresh machine: `browser_run` on first call installs Chromium then runs; second call reuses.
- Failure to install (offline, permission) surfaces as `status: "not_run"` with a specific reason.

---

### 0.3 Go sample service `SHIPPED`

**Problem.** Spec references `examples/go-service`; only `examples/node-service` exists. No proof the toolkit works on non-Node stacks.

**Surface.**
- `examples/go-service/` with `go.mod`, `cmd/api/main.go` (`net/http` server, `/health`, `POST /orders`), and `internal/order` package with unit tests.
- Integration test that runs `go test ./...` inside a sandbox and asserts pass.

**Acceptance.** Same three suites the Node sample supports (unit, integration, api) pass against the Go sample.

---

### 0.4 Web-app sample for `browser_run` `SHIPPED`

**Problem.** Current e2e test is API-only; `browser_run` isn't exercised by a real UI in this repo.

**Surface.**
- `examples/web-app/` — minimal Vite + React (or plain HTML) with a `/login` and `/dashboard` page.
- e2e test that drives `goto → fill → click → assert_visible` and asserts screenshot artifact is produced.

**Acceptance.** `pnpm test:e2e` (with Chromium installed) runs the browser flow end-to-end.

---

## Priority 1 — Missing primitive tools

### 1.1 `db_query` tool `SHIPPED`

**Problem.** Integration tests routinely need to assert database state ("the order row was created"). Today the agent has to shell out to `psql` via `command_run`, which is fragile and produces text that must be parsed.

**Surface.**
- Tool: `db_query`
- Input: `{ sandbox_id, engine: "postgres" | "sqlite" | "mysql", connection, sql, params? }`.
- Output: `{ rows: unknown[], rowCount: number, durationMs: number }`.
- Uses `pg` / `better-sqlite3` / `mysql2` as pluggable drivers, loaded on demand.
- Enforces the network policy on `connection.host`.
- Refuses connections whose database name matches `/prod/i` unless `RUNPROOF_ALLOW_PROD=1`.

**Acceptance.**
- Integration test that inserts a row via HTTP, then asserts the row is visible via `db_query` and returns exactly one match.
- Production-DB guard test: `database: "orders_prod"` is refused with a clear error.

---

### 1.2 `kafka_produce` / `kafka_consume` tools `SHIPPED` (v0.2.1)

**Problem.** Spec explicitly calls out Kafka as an example dependency. No primitive today.

**Surface.**
- Tools: `kafka_produce`, `kafka_consume`.
- Uses `kafkajs` under the hood.
- `kafka_consume` supports `{ timeoutMs, maxMessages, fromBeginning }` and returns a bounded, seek-safe read (never a live stream — evidence must be finite).

**Acceptance.** Integration test that spins Kafka via `service_start` (compose), produces a message, consumes it, and asserts payload equality.

---

### 1.3 `file_assert` tool `SHIPPED`

**Problem.** Snapshot / golden-file testing has no dedicated primitive. Agents fall back to `command_run 'diff ...'` which is coarse.

**Surface.**
- Tool: `file_assert`
- Input: `{ sandbox_id, path, kind: "exists" | "equals" | "contains" | "matches" | "json_schema", expected?, schema? }`.
- Output: an `AssertionResult`.

**Acceptance.** Unit test covers all five kinds; integration test asserts a generated build artifact under the sandbox workspace.

---

### 1.4 `log_search` tool `SHIPPED`

**Problem.** `service_logs` returns `tail` lines. The agent needs to search for error patterns across the whole log stream.

**Surface.**
- Tool: `log_search`
- Input: `{ sandbox_id, service, pattern, kind: "regex" | "substring", limit }`.
- Output: `{ matches: Array<{ line: string; lineNumber: number; ts?: string }> }`.

**Acceptance.** Integration test triggers a known-bad code path in the sample service and asserts `log_search` finds the panic line.

---

### 1.5 `coverage_report` tool `SHIPPED`

**Problem.** Coverage is a strong signal for whether a change was really exercised. The report doesn't include it.

**Surface.**
- Tool: `coverage_report`
- Input: `{ sandbox_id, format: "istanbul" | "gocover" | "cobertura", path }`.
- Output: `{ lines: number; covered: number; percent: number; perFile: Array<{ path, percent }> }`.
- `report` gains an optional `coverage` field.

**Acceptance.** Unit test parses fixture reports from all three formats.

---

### 1.6 `test_discover` tool `SHIPPED`

**Problem.** Agents guess test commands. `project_detect` says "vitest is installed" but not "which files, which named tests, how to filter."

**Surface.**
- Tool: `test_discover`
- Input: `{ sandbox_id, framework?: "vitest" | "jest" | "playwright" | "gotest" | "pytest" }`.
- Output: `{ framework, testFiles: string[], testCases?: Array<{ file, name }>, filterExample: string }`.

**Acceptance.** Runs against the Node sample and returns a non-empty `testFiles` array plus a copy-pasteable `test_run` filter example.

---

## Priority 2 — Determinism and evidence quality

### 2.1 `semantic_evaluate` tool `SHIPPED`

**Problem.** Spec calls for LLM-judgment as an OPTIONAL, clearly-labelled evaluator. Today the docs mention it; the tool doesn't exist.

**Surface.**
- Tool: `semantic_evaluate`
- Input: `{ criterion, actual, reference?, temperature?: number }`.
- Output: `{ verdict: "pass" | "fail" | "unclear"; explanation: string; kind: "llm_judgment" }`.
- Provider is configurable (default: use the calling agent's model via a callback; alternative: OpenAI-compatible endpoint from env).
- `report` guarantees `llm_judgment` results are never counted in `summary.passed` unless the caller explicitly opts in.

**Acceptance.** Test that a `semantic_evaluate` result never bumps `report.status` from `partially_verified` to `passed` by itself.

---

### 2.2 `snapshot` assertion kind `SHIPPED`

> Shipped in v0.3.0 — `testing/snapshot.ts`, `assert` kinds `snapshot_matches`/`snapshot_update`.
**Problem.** Snapshot testing is common; today `assert` can't do it.

**Surface.**
- New kinds in `assertions.ts`: `snapshot_matches`, `snapshot_update`.
- Baselines live under `<workspace>/.sandbox/snapshots/`.
- Diffs returned as unified diff strings in the assertion result.

**Acceptance.** Baseline created on first run, matched on second, breaking change produces a readable diff.

---

### 2.3 Timeline recorder `SHIPPED`

> Shipped in v0.3.0 — `execution/timeline.ts`, `timeline_get`, `report.timeline`.
**Problem.** Race conditions and startup ordering are hard to debug from stdout dumps.

**Surface.**
- Each sandbox owns a `timeline: Evidence[]` with monotonic timestamps.
- Every tool emits at least a "started"/"finished" evidence entry; `program_run`, `service_start`, `http_request`, `browser_run` emit rich structured events (port bound, healthcheck passed, request/response, DOM ready).
- `report` includes `timeline` inline.

**Acceptance.** After a full e2e run, the timeline contains ordered events for sandbox created, service started, healthcheck passed, requests, responses, browser navigations.

---

### 2.4 Trace correlation `SHIPPED`

> Shipped in v0.3.0 — `http_request` injects `x-request-id`; `log_search`/`service_logs` `request_id`; `report.failures[].related_evidence`.
**Problem.** Matching a failing HTTP response to the log line that produced it takes eyeball work.

**Surface.**
- `http_request` injects `x-request-id: <uuid>` when the caller doesn't provide one.
- `service_logs` and `log_search` accept `request_id` and filter to lines containing it.
- `report` cross-references evidence sharing a `request_id`.

**Acceptance.** Integration test that fails a specific request and produces a `report.failures[i].related_evidence` array pointing at exactly the log lines that mention the same request-id.

---

## Priority 3 — Reliability & performance

### 3.1 Flake detector `SHIPPED`

> Shipped in v0.3.0 — `test_run { runs, mode }`.
**Problem.** Reruns hide flakes. The skill tells the agent not to blindly rerun; the MCP should make deliberate rerun cheap and honest.

**Surface.**
- `test_run` accepts `{ runs: number, mode: "first" | "all" | "detect_flake" }`.
- In `detect_flake` mode, runs N times and reports pass rate, plus one representative failure and one representative pass.

**Acceptance.** A test whose script randomly fails 30% of the time reports `pass_rate: ~0.7` with N=20.

---

### 3.2 Retry budget `SHIPPED`

> Shipped in v0.3.0 — `consumeRetryBudget` in `execution/test-runner.ts`.
**Problem.** An agent can loop `test_run` forever. The skill says don't; the MCP should also enforce.

**Surface.**
- Per-sandbox counter: max identical (command, cwd) reruns within a window (default 3 in 60s).
- `test_run` returns `status: "blocked", reason: "retry_budget_exceeded"` when tripped.

**Acceptance.** Unit test that 4 identical `test_run` calls in quick succession — the 4th is blocked.

---

### 3.3 Sandbox dependency cache `SHIPPED`

> Shipped in v0.3.0 — docker runtime cache mounts (`RUNPROOF_CACHE_DIR`, `sandbox_create.cache`).
**Problem.** Every sandbox re-installs deps. Slow.

**Surface.**
- Host-level cache dirs (`~/.pnpm-store`, `~/.cache/go-build`, `~/.cache/pip`) mounted read-write.
- `sandbox_create` accepts `cache: false` to opt out.

**Acceptance.** Second `pnpm install` in a fresh sandbox is at least 5× faster than the first.

---

### 3.4 Parallel `test_run` `SHIPPED`

> Shipped in v0.3.0 — `test_run_batch`.
**Problem.** Independent test suites run sequentially today.

**Surface.**
- New tool `test_run_batch` that takes an array of `TestRunInput`, honors `parallelism`, respects the sandbox's CPU limit.
- Output is `TestResult[]` in input order.

**Acceptance.** Running 4 no-op tests concurrently completes in ≤ 1.5× the time of one, not 4×.

---

## Priority 4 — Security hardening

### 4.1 Real container hardening `SHIPPED` (seccomp profile: v0.3.0, opt-in)

**Surface.**
- `--read-only` rootfs.
- `--tmpfs /tmp` for scratch.
- `--cap-drop=ALL` then re-add only what tests need (usually nothing).
- `--security-opt no-new-privileges`.
- `--pids-limit`, `--memory`, `--cpus` from the sandbox's `ResourceLimits`.
- Optional custom seccomp profile.

**Acceptance.** From inside the sandbox, attempts to `mount`, `mknod`, `ptrace` fail; a memory-hungry allocation is OOM-killed at the configured limit.

---

### 4.2 Egress proxy `SHIPPED`

> Shipped in v0.3.0 — `security/egress-proxy.ts` (cooperative on process runtime; see docs/security.md).
**Problem.** Network policy today is enforced only inside `http_request` (URL string check). A test script that spawns `curl` directly bypasses it.

**Surface.**
- Per-sandbox HTTP proxy (`http_proxy` / `https_proxy` env vars) that enforces the allowlist at connection level.
- All outbound traffic from the sandbox routed through it (Docker network namespace makes this straightforward).

**Acceptance.** A test that does `curl https://random.example.com` from inside the sandbox fails with a proxy denial, even though the URL never touched `http_request`.

---

### 4.3 Secret redactor `SHIPPED`

> Shipped in v0.2.0 — `security/secret-redactor.ts`.
**Problem.** stdout/stderr can leak secrets. Agents ingest them verbatim.

**Surface.**
- Middleware in `command-executor.ts` and `service_logs` that regex-scrubs known patterns before returning: AWS access keys (`AKIA...`), Slack tokens, GitHub PATs (`ghp_...`), private-key BEGIN/END blocks, JWTs, generic `password=`.
- Configurable additional patterns via env.
- Replaces matches with `[REDACTED:<pattern-name>]`.

**Acceptance.** A test that prints an AWS-shaped key produces stdout with `[REDACTED:aws_access_key]` in place.

---

### 4.4 Audit log `SHIPPED`

> Shipped in v0.2.0 command-level; v0.3.0 every tool call with hashed input (`tool-registry.ts`).
**Problem.** No forensic trail of what the agent asked the MCP to do.

**Surface.**
- JSONL file at `<artifacts>/audit.log`: `{ ts, sandbox_id, tool, input_hash, exit_status, duration_ms }` per call.
- Rotated per sandbox.
- Inputs are hashed (not stored raw) — inspectable but doesn't grow unbounded and doesn't leak secrets.

**Acceptance.** After a full e2e run, `audit.log` contains one entry per MCP tool call, ordered.

---

## Priority 5 — Developer experience

### 5.1 Standalone CLI `SHIPPED`

> Shipped in v0.2.0; v0.3.0 adds `--out/--junit/--strict`, `doctor`, `mcp`.
**Problem.** Toolkit today requires an MCP client. CI wants a plain command.

**Surface.**
- `runproof run <contract.yaml>` — reads a `self-test.yaml`, orchestrates the equivalent tool calls, writes a report to stdout (JSON) and a human-readable summary to stderr.
- `runproof dev` — the MCP stdio server (same as `pnpm dev`).

**Acceptance.** In a fresh repo, `runproof run self-test.yaml` produces a report and exits 0/1 by final status.

---

### 5.2 GitHub Action `SHIPPED`

> Shipped in v0.2.0; v0.3.0 fixes action path + input injection, adds artifacts upload and PR comment.
**Surface.** `action.yml` at repo root plus a small runner script that:
- Runs the CLI against the repo's `self-test.yaml`.
- Uploads artifacts (screenshots, traces).
- Posts a summary comment on the PR (pass/fail per level, links to artifacts).

**Acceptance.** A test workflow on the sample services green-lights when the code is correct, red when a deliberately introduced bug lands.

---

### 5.3 Prometheus metrics `SHIPPED`

> Shipped in v0.3.0 — `observability/metrics.ts`, `RUNPROOF_METRICS_PORT`.
**Surface.** Optional HTTP endpoint on `:9090/metrics` when `RUNPROOF_METRICS_PORT` is set: counters for tool calls per tool, histograms for durations, gauges for live sandboxes/processes/services, counter for policy denials by kind.

**Acceptance.** `curl :9090/metrics` after a run shows non-zero values on the relevant series.

---

### 5.4 MCP client config generator `SHIPPED`

> Shipped in v0.3.0 — `runproof install-config <claude|claude-code|cursor|windsurf|vscode> [--docker]`.
**Surface.** `runproof install-config <claude|cursor|windsurf>` — writes the correct block into the user's config file, backing up first.

**Acceptance.** After running for each supported client, the client picks up the server on next launch without manual editing.

---

## Priority 6 — Ecosystem adapters

### 6.1 Framework result normalizers `SHIPPED`

> Shipped in v0.3.0 — `testing/parsers.ts` (junit, vitest, jest, playwright, gotest, tap); `test_run.parser` returns `cases`.
**Problem.** `test_run` today only knows the process exit code. Individual test names, failures, and durations require framework-specific parsing.

**Surface.**
- Parsers for Vitest / Jest / Playwright / Go test / pytest / JUnit XML.
- `test_run` accepts `{ parser: "vitest" | ... }` and returns `TestResult[]` with one entry per test case, not one per invocation.

**Acceptance.** Running the Node sample's Vitest with the vitest parser returns exactly one `TestResult` per test case, with correct pass/fail per case.

---

### 6.2 Contract file loader `SHIPPED`

> Shipped in v0.3.0 — `contract/schema.ts` + `contract/runner.ts`, `contract_run` tool, contract v2.
**Problem.** `self-test.yaml` is documented as the contract format but isn't executable.

**Surface.**
- `apps/mcp-server/src/contract/loader.ts` — parses the YAML into a plan.
- Standalone CLI (5.1) consumes it directly.

**Acceptance.** A contract listing unit + api + e2e levels is executed end-to-end.

---

### 6.3 Regression baseline store `SHIPPED`

> Shipped in v0.3.0 — `baseline_save`, `report_diff` (`.sandbox/history/<key>.json`).
**Problem.** "Did this PR break a previously-passing test?" is a common question.

**Surface.**
- After each run on `main`, `report` output is persisted to `.sandbox/history/<git-sha>.json`.
- New tool `report_diff` compares two runs and highlights: tests that went from pass → fail, tests newly added, tests newly removed.

**Acceptance.** A PR that breaks a test surfaces exactly that test's regression in the diff report.

---

## Sequencing

The recommended order to attack these — highest ROI first, dependencies respected:

1. **6.1 Framework adapters + 1.6 `test_discover`** — smallest change, biggest immediate uplift for agents dropped into unfamiliar repos.
2. **1.1 `db_query`** — the single most-requested missing primitive; unblocks realistic integration tests.
3. **0.1 Docker runtime + 4.1 Container hardening + 4.3 Secret redactor** — closes the security gap that today is documented but not enforced.
4. **1.5 Coverage report + 3.1 Flake detector** — makes the report a signal, not just a checkmark.
5. **5.1 Standalone CLI + 5.2 GitHub Action** — makes the toolkit useful outside a single agent's session.
6. **0.3 Go sample + 0.4 Web-app sample + 0.2 Playwright auto-install** — proves the toolkit works on more than the one stack it was born in.
7. Everything else, as demand appears.

---

## Non-goals

Explicit list of things this toolkit will not become, to keep scope bounded:

- **A general-purpose CI runner.** The toolkit runs tests to produce evidence for an agent; it does not replace CI.
- **A production monitoring system.** Nothing here is designed to run against live traffic.
- **A prompt framework or agent framework.** The Skill is Markdown; the MCP server executes. There is no agent code in this repo.
- **A load-testing tool.** Performance testing is out of scope; deterministic correctness is in scope.
