# Regression Scope

The change is safe only when the tests around it still pass — not just the tests for it.

## How to pick the scope

1. **Direct callers.** Grep the repo for the symbol you changed:
   ```
   command_run { command: "rg -l 'orderService\\.create' src/" }
   ```
   Every file that appears imports your change. Their tests are in scope.
2. **Same module / package.** Run the whole test file, not just the case you're modifying — sibling tests catch structural regressions.
3. **User-journey tests.** If the change is on a hot path, run the e2e suite even if the change looks isolated.
4. **CI mirror.** If the repo has `.github/workflows/ci.yml`, mirror the test steps it runs. That's the target the PR must meet anyway.

## Prioritize by cost

| Distance         | Cost         | Rule                                          |
| ---------------- | ------------ | --------------------------------------------- |
| Same file        | Cheap        | Always run.                                   |
| Same module      | Cheap–medium | Always run.                                   |
| Importer modules | Medium       | Run when time allows; mark NOT_RUN otherwise. |
| Full repo        | Expensive    | Run before "done", or mirror CI.              |
| e2e              | Expensive    | Run when the change touches a real journey.   |

## Signaling regressions

When a previously-passing test now fails after your change, that is a regression, not a flake. Reproduce twice; if consistent, treat the change as broken.

## Reporting missing scope

If you skipped a level to save time, the report must say so:

```
Regression   PARTIAL — did not run e2e; time constraint
```

Never hide skipped scope inside a green PASS.
