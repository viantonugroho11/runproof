# Mutation Testing

Tests that pass are not necessarily tests that check anything. Mutation testing flips operators, constants, and branches in the code under test and reruns the suite; a mutant that survives means no test noticed the change.

## When to use

- The change adds tests and you need to show they actually constrain behavior.
- Critical logic (money, auth, permissions) where coverage % looks fine but trust is low.
- Reviewer asks "do these tests prove anything?"

Optional gate. Expensive — scope it to changed files only.

## Tools

| Language | Tool                   | Scope to diff                                  |
| -------- | ---------------------- | ---------------------------------------------- |
| TS / JS  | Stryker                | `--mutate "src/changed.ts"` or `--incremental` |
| Python   | mutmut, cosmic-ray     | `--paths-to-mutate`                            |
| Java     | PIT                    | `-DtargetClasses`, `withHistory`               |
| Go       | go-mutesting, gremlins | package path                                   |
| Rust     | cargo-mutants          | `--file`                                       |

```
command_run {
  sandbox_id: <sb>,
  command: "npx stryker run --mutate 'src/billing/**/*.ts' --reporters json,clear-text",
  timeout_seconds: 900
}
```

## Reading results

- **Killed** — a test failed. Good.
- **Survived** — no test failed. Either missing assertion or equivalent mutant.
- **No coverage** — no test even ran that line.
- **Timeout** — usually counts as killed (infinite loop was noticed).

Report the mutation score for changed files and list surviving mutants with file:line. Do not chase 100% — equivalent mutants exist. Flag survivors on critical branches; ignore survivors in logging / formatting.

## Reporting

One `TestResult` for the mutation run: score, killed / survived / no-coverage counts, top surviving mutants. A survivor is a finding about the tests, not a bug in the code — label it that way.
