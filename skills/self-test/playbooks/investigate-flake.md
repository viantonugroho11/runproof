# Playbook — Investigate a flaky test

Use when the task is "test X sometimes fails, figure out why".

## Steps

1. **Reproduce**
   - `test_run` the suspect test alone, 5 times. Record pass/fail ratio.
   - < 100% pass = flake confirmed. 100% pass over 5 runs = latent flake; try 20 if the user is convinced.

2. **Read the test**
   - Any `Math.random`, `Date.now`, `new Date`, `setTimeout` without a `waitFor`?
   - Any iteration over an unordered collection (`Map`, `Set`, hash map)?
   - Any external I/O (fetch, DNS, disk) with no timeout?
   - Any dependency on another test's state (shared globals, DB state not reset)?

3. **Read the code under test**
   - Look for the same suspects.
   - Look for `Promise.race`, unhandled promise rejection, backgrounded jobs the test doesn't await.

4. **Bisect the assumption**
   - Freeze the clock. Re-run. Still flaky? Not a time issue.
   - Seed randomness. Re-run. Still flaky? Not a random issue.
   - Isolate: run the test in a fresh sandbox. Still flaky? Not test-order dependent.

5. **Classify**
   - Real race condition in production code → fix the code.
   - Test assumes ordering the code doesn't guarantee → fix the test.
   - Environmental (port, DNS, disk) → fix the environment; do not commit a retry.

6. **Add a deterministic version**
   - Same coverage, no flake. Prove it: 20 runs, 100% pass.

7. **Report**
   - Cite: original flake rate, classification, fix applied, post-fix rate.

## Gotchas

- The "fix" is a retry loop → see `references/anti-patterns.md` #2 and #7. Not acceptable.
- The "fix" is `.skip` → not acceptable without a filed follow-up and the user's approval.
- Race exposed by CI concurrency but not local — reproduce with the same parallelism setting.
- Flake that only appears on ARM / Linux / … environment matters; document.
