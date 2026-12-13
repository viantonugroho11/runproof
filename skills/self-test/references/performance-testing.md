# Performance Testing

Scope: catch obvious regressions (a 100ms endpoint became a 5s endpoint). Not: load testing, capacity planning, latency budgets — those belong in dedicated tooling.

## When to check

- Change touches a hot path (frequently called function, request handler, DB query).
- Change adds a new I/O call (external HTTP, DB, cache).
- PR reviewer or user asks about "speed" / "latency" / "cost".

## How

### Endpoint timing

```
http_request { sandbox_id: <sb>, method: "GET", url: "http://localhost:3000/heavy" }
# response includes duration_ms
scripts/evidence assert { kind: \"http_status", actual: 200, expected: 200 }
# soft threshold — report it, don't fail on it unless spec says
```

### Command timing

```
command_run { sandbox_id: <sb>, command: "/usr/bin/time -v pnpm build 2>&1", timeout_seconds: 120 }
# parse the "Elapsed (wall clock) time" line
```

### Micro-benchmark

If the repo uses `benchmark.js`, `vitest bench`, or `go test -bench`, run those and compare against the baseline stored in-repo. If no baseline exists, print the numbers and note "no baseline".

## Thresholds

- Hard fail only when the spec provides a number (e.g. "must respond under 500ms p95").
- Soft warn when a hot path is 2× slower than before.
- Never invent a threshold to make a test fail. Report the number, let the human decide.

## Common pitfalls

- Timing a cold start (JIT / cache) — always warm up first.
- Comparing across machines — meaningless without the same hardware.
- Measuring wall clock when CPU time is what matters (or vice-versa).
- Single-run measurements — use N ≥ 5 and report the median.

## Reporting

```
Performance   PASS
  GET /orders  median 42ms over 10 runs (was 38ms in baseline; +10%)
  pnpm build   28.4s (baseline 27.2s; +4%)
```

If timing was measured but no baseline is available:

```
Performance   INFO
  GET /orders  median 42ms over 10 runs (no baseline)
```

Do not report `PERFORMANCE PASS` when nothing was measured. Say `NOT_RUN` instead.
