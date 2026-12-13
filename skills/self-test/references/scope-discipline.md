# Scope Discipline

The test contract defines scope. The run stays inside it. Every out-of-scope test you write costs review time and hides the intended change under churn.

## Rules

1. **One task, one contract.** If you find a second problem, note it, don't fix it in the same run.
2. **No opportunistic refactors.** If the change is "add endpoint", do not also rename helpers, reformat unrelated files, or bump dependencies.
3. **No test-count inflation.** Do not add tests for pre-existing untested code just because you noticed it. Note the gap; suggest a follow-up.
4. **No infrastructure introduction.** If the repo doesn't have Playwright and the task doesn't require a UI test, don't install it.
5. **No dependency changes** unless the contract explicitly requires them.

## When scope expansion is legitimate

- The change genuinely requires it (adding an endpoint that requires a new column in the DB — the migration is in scope).
- A test failure exposes an unrelated bug that blocks completion (fix minimally, note in report).
- The user explicitly widens the scope mid-run.

In all three cases, note the expansion in the report so the human reviewer sees it.

## Signaling out-of-scope findings

Use the `notes` field of the `scripts/evidence report` input:

```
notes: |
  Out-of-scope findings noted, NOT addressed in this run:
  - src/legacy/parse.ts has a null-deref at line 88 (unrelated to this change).
  - Vitest config has a deprecated flag; will emit warning in Vitest 2.
```

Then in your final message, spend one line each on those. No fixes.

## Anti-pattern: "while I was there"

Symptom: PR diff has 40 files touched, half unrelated to the described change.

Why bad: Review is impossible. Regressions become invisible.

Correct: Split into follow-up tasks; keep this run focused.
