# Tool Cookbook — Copy-paste call sequences

Every recipe assumes a Skill run in progress. Substitute `<sb>` for your `sandbox_id`. Lines starting with `scripts/evidence` run in your own shell with the JSON on stdin; everything else is an MCP call.

## Recipe 1 — Detect and set up

```
test_discover { workspace: "/abs/path" }   # plus read package.json / go.mod / Makefile
sandbox_create { workspace: "/abs/path" }
# retain sandbox_id from response
```

## Recipe 2 — Unit tests only

```
test_run { sandbox_id: <sb>, type: "unit", command: "pnpm test" }
scripts/evidence report { results: [<result>] }
```

## Recipe 3 — API endpoint end-to-end (no browser)

```
sandbox_create { workspace }
service_start { sandbox_id: <sb>, name: "postgres", kind: "compose", composeService: "postgres" }
program_run  { sandbox_id: <sb>, command: "pnpm start", port: 3000, healthcheck: "http://localhost:3000/health", timeout_seconds: 30 }

test_run    { sandbox_id: <sb>, type: "unit", command: "pnpm vitest run src/orders" }

# happy path
http_request { sandbox_id: <sb>, method: "POST", url: "http://localhost:3000/orders", body: { product_id: "P-1", amount: 10000 } }
scripts/evidence assert       { kind: \"http_status", actual: <status>, expected: 201 }
scripts/evidence assert       { kind: \"json_path",  actual: <body>, path: "$.order.status", expected: "created" }

# adversarial
http_request { ..., body: { product_id: "P-1", amount: -1 } }
scripts/evidence assert       { kind: \"http_status", actual: <status>, expected: 400 }

program_stop  { sandbox_id: <sb>, process_id: <pid> }
service_stop  { sandbox_id: <sb>, name: "postgres" }
scripts/evidence report        { results: [...] }
sandbox_destroy { sandbox_id: <sb> }
```

## Recipe 4 — Browser flow (login → dashboard)

```
service_start / program_run  # same as recipe 3
browser_run {
  sandbox_id: <sb>,
  base_url: "http://localhost:3000",
  trace: true,
  steps: [
    { action: "goto", url: "/login" },
    { action: "fill", selector: "#email",    value: "test@example.com" },
    { action: "fill", selector: "#password", value: "test-password" },
    { action: "click", selector: "button[type=submit]" },
    { action: "wait_for", selector: "[data-testid=dashboard]", timeout_ms: 5000 },
    { action: "assert_visible", selector: "[data-testid=dashboard]" },
    { action: "screenshot", name: "dashboard" }
  ]
}
```

## Recipe 5 — DB migration up/down/up

```
service_start { sandbox_id: <sb>, name: "postgres", kind: "compose", composeService: "postgres" }
command_run   { sandbox_id: <sb>, command: "pnpm migrate up",   timeout_seconds: 60 }
command_run   { sandbox_id: <sb>, command: "pnpm migrate down", timeout_seconds: 60 }
command_run   { sandbox_id: <sb>, command: "pnpm migrate up",   timeout_seconds: 60 }
# assert schema by running a query the new column requires
```

## Recipe 6 — Isolate flake

```
test_run { sandbox_id: <sb>, type: "unit", command: "pnpm vitest run src/flaky.test.ts", timeout_seconds: 30 }
# if failed:
service_logs { sandbox_id: <sb>, name: "api", tail: 500 }
# rerun once with seeded random / fixed clock
test_run { sandbox_id: <sb>, type: "unit", command: "SEED=1 pnpm vitest run src/flaky.test.ts" }
# do NOT rerun blindly — see nondeterminism.md
```

## Recipe 7 — Reproduce-first bugfix

```
# 1. Write the failing test that captures the bug (edit files locally, not via MCP)
test_run { sandbox_id: <sb>, type: "unit", command: "pnpm vitest run src/bug.test.ts" }
# assert this fails — that's the bug reproduced
# 2. Fix the code
# 3. Rerun
test_run { sandbox_id: <sb>, type: "unit", command: "pnpm vitest run src/bug.test.ts" }
# now must pass — plus full regression
test_run { sandbox_id: <sb>, type: "unit", command: "pnpm test" }
```

## Recipe 8 — Post-fix report

```
scripts/evidence report {
  results: [<every TestResult from the run>],
  evidence: [
    { kind: "http_response", data: { status: 201, ... }, timestamp: "..." },
    { kind: "browser_screenshot", data: { path: "artifacts/.../dashboard.png" }, timestamp: "..." }
  ],
  notes: "e2e trace at artifacts/.../trace.zip"
}
```

## Recipe 9 — Flaky or not?

```
test_run { sandbox_id: <sb>, type: "integration", command: "pnpm vitest run src/queue", runs: 10, mode: "detect_flake" }
# → { status: "failed", flaky: true, flake: { pass_rate: 0.7, representative_failure: { run: 3, message } } }
# Report it as FLAKY with the pass rate. Do not report PASS. Investigate the representative failure.
```

## Recipe 10 — Per-test-case results

```
test_run { sandbox_id: <sb>, type: "unit", command: "pnpm vitest run --reporter=json --outputFile=.sandbox/vitest.json", parser: "vitest", report_file: ".sandbox/vitest.json" }
test_run { sandbox_id: <sb>, type: "unit", command: "go test -json ./...", parser: "gotest" }
test_run { sandbox_id: <sb>, type: "unit", command: "pytest --junitxml=.sandbox/junit.xml", parser: "junit", report_file: ".sandbox/junit.xml" }
test_run { sandbox_id: <sb>, type: "unit", command: "node --test --test-reporter=tap", parser: "tap" }
# result.cases[] has one entry per test; report() summarises them under `cases`.
```

## Recipe 11 — Trace a failing request to its log line

```
service_start { sandbox_id: <sb>, name: "api", kind: "process", command: "pnpm start", healthcheck: "http://localhost:3000/health" }
http_request  { sandbox_id: <sb>, method: "POST", url: "http://localhost:3000/orders", body: {...} }   # → { status: 500, request_id: "abc…" }
log_search    { sandbox_id: <sb>, service: "api", request_id: "abc…" }                                  # → the stack trace for THIS request
scripts/evidence report {
  sandbox_id: <sb>,
  results: [{ id, name: "POST /orders", type: "api", status: "failed", failures: [{ message: "500", request_id: "abc…" }] }],
  evidence: [<http_request result>, <log_search result>]
}
# → failures[0].related_evidence contains exactly the http + log evidence for that request.
```

The service must log the `x-request-id` header for this to work. Most frameworks have a middleware for it.

## Recipe 12 — Parallel suites + snapshot

```
test_run_batch { sandbox_id: <sb>, tests: [
  { type: "unit", command: "pnpm --filter api test" },
  { type: "unit", command: "pnpm --filter web test" },
  { type: "unit", command: "go test ./..." }
] }
assert { sandbox_id: <sb>, kind: "snapshot_matches", name: "orders-response", actual: <body> }
```

## Recipe 13 — Regression check against main

```
scripts/evidence report-diff --base .sandbox/history/latest.json --head report.json
# regressions: [{ name, from: "passed", to: "failed" }] → your change broke it.
# after a green run on main: save report.json as .sandbox/history/<git sha>.json and latest.json
```

## Recipe 14 — Run a whole contract

Walk the contract's steps with the executor tools, then `scripts/evidence report`. On CI or for a human: `ai-self-test run self-test.yaml`.

## What not to do

- Do not call `command_run "rm -rf ..."` to "clean up" — the sandbox is torn down by `sandbox_destroy`.
- Do not call `command_run "curl ..."` when `http_request` is the intended tool — you lose the policy layer.
- Do not compose your own retry loop. Call `test_run` once per intentional run, or use `runs` + `mode: "detect_flake"`. The retry budget blocks loops.
- Do not widen `allowHosts` or set `network: "open"` to get past an egress denial without asking the human.
- Do not call `sandbox_destroy` before `timeline_get` and `scripts/evidence report` — you lose artifact paths.
