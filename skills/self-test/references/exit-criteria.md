# Exit Criteria — When Am I Done?

## The bright line

You are done when ALL of the following are true:

1. Every level in the test contract's `test_levels` returned `PASS`.
2. Every entry in the contract's `invariants` has at least one passing test that asserts it.
3. Every entry in `evidence_required` appears in the report's `evidence` or `artifacts`.
4. Every adversarial case in `adversarial_cases` was executed (may pass OR return the expected rejection — both count).
5. The regression suite (as chosen per `regression-scope.md`) is green.
6. No test in the run is `UNKNOWN`. No level is `NOT_RUN` unless the contract explicitly allows it and the report says so.
7. The `status` field from `scripts/evidence report` is `passed` or `partially_verified` — never `failed`.

## Bail conditions (stop early, hand back to human)

Stop and escalate when:

- A test failure appears to require prod credentials to reproduce.
- The change is larger than the contract's scope — the contract needs revision by the user.
- Repeated failures with no root cause identifiable after 3 hypothesis/fix iterations.
- The MCP tool you need (e.g. Playwright) is not installed AND installing it is not something you can do here.

## Bail message template

```
Stopping short of full verification.
Reason: <one line>
What passed: unit 42/42, integration 18/18.
What did not: e2e — Chromium not installed on host.
Suggested next step: `pnpm exec playwright install chromium`, then rerun.
```

## Do not confuse "green enough" with "done"

- 100% coverage without adversarial cases is not done.
- All new tests pass but the regression suite wasn't run — not done.
- e2e was skipped for a UI change to save time — not done, PARTIALLY_VERIFIED.
- Tests pass but an unrelated `console.error` appeared during the run — investigate before declaring done.
