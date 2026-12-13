# Framework Adapters — Command Reference

Copy-paste commands per framework. All run inside a sandbox via `test_run` or `command_run`.

## Per-case results — always set `parser`

`test_run` without `parser` only knows the exit code: one row per suite. With `parser` the report lists every test case, and an acceptance criterion can point at the one case that proves it (`<result id>::<case name>`). Default to the parser form below. Drop it only when the framework has no machine-readable reporter.

| Framework               | Command                                                                                            | `parser`     | `report_file`               |
| ----------------------- | -------------------------------------------------------------------------------------------------- | ------------ | --------------------------- |
| Vitest                  | `pnpm vitest run <paths> --reporter=json --outputFile=.sandbox/vitest.json`                        | `vitest`     | `.sandbox/vitest.json`      |
| Jest                    | `pnpm jest <paths> --json --outputFile=.sandbox/jest.json`                                         | `jest`       | `.sandbox/jest.json`        |
| Playwright              | `pnpm playwright test <paths> --reporter=json` (or `PLAYWRIGHT_JSON_OUTPUT_NAME=.sandbox/pw.json`) | `playwright` | `.sandbox/pw.json` when set |
| Go                      | `go test -json ./...`                                                                              | `gotest`     | — (stdout)                  |
| Node built-in           | `node --test --test-reporter=tap`                                                                  | `tap`        | — (stdout)                  |
| pytest / Maven / Gradle | emit JUnit XML (`--junitxml=.sandbox/junit.xml`, `target/surefire-reports/*.xml`)                  | `junit`      | the XML path                |

Set the `parser` per framework from the table below.

## Vitest

```
pnpm vitest run                                   # all tests
pnpm vitest run src/orders                        # filter by path
pnpm vitest run -t "creates an order"             # filter by test name
pnpm vitest run --reporter=verbose                # per-test output
pnpm vitest run --coverage                        # coverage
```

## Jest

```
pnpm jest
pnpm jest src/orders                              # filter by path
pnpm jest -t "creates an order"                   # filter by name
pnpm jest --listTests                             # discover
pnpm jest --coverage
```

## Playwright test

```
pnpm playwright test
pnpm playwright test tests/e2e/login.spec.ts
pnpm playwright test --grep "@smoke"
pnpm playwright test --reporter=list
pnpm playwright test --trace on                   # every test traces
pnpm playwright test --headed                     # local debugging only
```

## Go test

```
go test ./...
go test ./internal/orders
go test -run TestCreateOrder ./internal/orders
go test -race ./...                               # race detector
go test -cover ./...
go test -json ./...                               # machine-readable
```

## Python — pytest

```
pytest
pytest tests/test_orders.py
pytest -k "create_order"
pytest -x                                          # stop on first fail
pytest --junitxml=report.xml
pytest --cov=src
```

## Java — Maven

```
mvn test
mvn -Dtest=OrderServiceTest test
mvn -Dtest=OrderServiceTest#createsOrder test
```

## Java — Gradle

```
./gradlew test
./gradlew test --tests "com.example.OrderServiceTest"
./gradlew test --tests "com.example.OrderServiceTest.createsOrder"
```

## Node built-in

```
node --test
node --test tests/orders.test.js
```

## Interpreting exit codes

All the above use exit code 0 = pass, non-zero = fail. `test_run` translates to `TestStatus`.

## Machine-readable output

When available, prefer machine-readable reporters (`--json`, `--junitxml`, `--reporter=json`) — a future MCP parser (see roadmap 6.1) will turn each test case into its own `TestResult`. For now, `stdout_contains` on the summary line is the workaround:

```
scripts/evidence assert { kind: \"stdout_contains", actual: <stdout>, expected: "42 passed" }
```

## Do not

- Mix frameworks (Vitest + Jest) in one repo without reason.
- Invoke test runners from `npx` when the repo has them as `devDependencies` — use `pnpm exec` / the `scripts` entry.
- Rely on the `--watch` flag inside the MCP — it never terminates and `test_run` will time out.
