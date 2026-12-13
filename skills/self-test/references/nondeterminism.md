# Non-determinism

Some tests fail sometimes and pass sometimes. That's not "sometimes it works" — it's a bug, either in the code or the test.

## Classification

- **Real bug, exposed under a specific interleaving** — race condition, order-dependent state, wall-clock reliance. Fix the code.
- **Test-only flake** — test assumes ordering the code doesn't guarantee (e.g., unordered map iteration). Fix the test.
- **Environmental** — DNS blip, port collision, disk full. Fix the environment; do not commit a retry.

## Detection

1. Rerun with the same seed / same environment. If it fails again → deterministic, treat as a normal failure.
2. Rerun 5+ times. Count pass rate. If < 100%, it's a flake.
3. Look for: `Math.random`, `Date.now`, `new Date()` without a clock, `setTimeout` without `waitFor`, iteration over `Map` / `Set`, `Promise.race`.

## Handling

Do NOT:

- Loop `test_run` until it passes.
- Add sleep-based retries in the code to "smooth over" the race.
- Delete or `.skip` the test to make CI green.

Do:

- Seed randomness (`--seed`, `SEED=1`, `PYTHONHASHSEED=0`).
- Freeze the clock (`vi.useFakeTimers()`, `time.freeze()`, Sinon).
- Replace `Promise.race` with explicit ordering.
- If the flake is genuinely environmental (port taken), fix the environment (pick a free port) and note it.

## Reporting

A test that failed once and passed once is `UNKNOWN` in the report. Not PASS.

If confirmed flaky:

```
FlakyTest    FLAKY 3/5 pass rate — quarantined at src/foo.test.ts:12
```

Ownership: quarantine, then file a follow-up. Never leave a green report on a known-flaky test without saying so.
