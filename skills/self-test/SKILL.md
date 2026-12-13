---
name: self-test
description: Verify that your implementation actually works by executing it, not by describing it. Runs tests, launches services, drives browsers, aggregates evidence, and iterates on failures. Use before claiming any coding task complete.
---

# Self-Test Skill

You just changed code. Do not say "tests passed" unless a test actually ran and returned a passing result via one of the MCP tools below. This skill tells you how to prove the change works.

Never confuse:
- `PASS` — a real execution completed and its assertions succeeded.
- `FAIL` — a real execution completed and its assertions failed.
- `NOT_RUN` — the check should have run but couldn't (missing tool, missing dep, blocked by policy).
- `BLOCKED` — dependency failed (DB won't start, service down).
- `UNKNOWN` — the evidence is ambiguous — do not report it as PASS.

## Available MCP tools

Execution primitives (all in this repo's MCP server):

- **Ticket / scope:** `ticket_detect`, `scope_from_changes`
- **Discover / sandbox:** `project_detect`, `test_discover`, `sandbox_create`, `sandbox_destroy`, `command_run`
- **Run things:** `program_run`, `program_stop`, `service_start`, `service_stop`, `service_logs`
- **Tests:** `test_run` (`runs`/`mode` for flakes, `parser` for per-case results), `test_run_batch` (independent suites in parallel), `coverage_report`, `contract_run` (execute a contract YAML end-to-end)
- **Probes:** `http_request` (returns a `request_id`), `browser_run`, `browser_install`, `db_query`, `kafka_produce`, `kafka_consume`
- **Assertions:** `assert` (incl. `snapshot_matches`), `file_assert`, `semantic_evaluate` (always `llm_judgment`, never a pass)
- **Evidence:** `log_search` (by pattern or `request_id`), `timeline_get`, `report`, `baseline_save`, `report_diff`

The server enforces some rules for you. Treat the signals below as information, never as obstacles to route around:

- `blocked` + `retry_budget_exceeded`: you reran the same test too often. Read the failure; do not wait and retry.
- Egress denials (`curl` gets 403, `egress_denied` in the timeline): the sandbox network is `restricted`. Ask the human before widening `allowHosts`.
- `path denied` / `filesystem policy denied`: the path is outside the workspace. Fix the path.

The MCP server never reasons about correctness — it only executes and returns evidence. All reasoning happens here.

## Evidence scripts

[`scripts/evidence`](scripts/README.md) turns evidence you already collected into results. Use it when an MCP tool is unavailable or when you want to recompute a verdict from saved JSON. It is deterministic, runs nothing, and opens no network or sandbox.

```sh
scripts/evidence report --in results.json    # same verdict as the report tool; exit 1 when failed
scripts/evidence extract-ac < ticket.md       # acceptance criteria from ticket text
scripts/evidence help                         # every command, its input and its output
```

The logic-only MCP tools (`report`, `assert`, `report_diff`, `ac_extract`, `ticket_detect`, `scope_from_changes`) compute the same results from the same library, and they are **deprecated** in favour of these scripts (removed in 1.0). Their results carry `deprecated.replacement`; follow it. `project_detect`, `file_assert`, `baseline_save`, `semantic_evaluate` and `contract_run` are deprecated too. See [Deprecated tools](../../docs/mcp-tools.md#deprecated-tools).

## Phase 1 — Understand

If the task references a ticket (Jira URL, a key like `MM-2527`, or "self-test this ticket"), or the branch name carries a key, follow [`playbooks/ticket.md`](playbooks/ticket.md) first. It sets the scope and the acceptance criteria the report must answer.

Before writing any test:
1. Call `project_detect` on the workspace. Read the response: languages, test frameworks, Docker, existing scripts.
2. Read the changed files and any tests that already cover them.
3. Read CI config (`.github/workflows`, etc.) — mirror what CI does; don't invent new frameworks.

Do not invent test infrastructure. If the project uses `vitest`, use `vitest`. If it has a Makefile target `make test`, use that.

## Phase 2 — Build a test contract

Load `references/test-strategy.md`. Write (mentally, or as a YAML file for complex changes) a contract listing:
- Expected behavior — what SHOULD happen for correct input?
- Invariants — what must always be true (e.g. amount > 0, HTTP 201 on success)?
- Edge cases — empty, null, zero, negative, max, unicode.
- Regression risks — what nearby behavior could this break?
- External dependencies — does this need a DB, Kafka, Redis, a browser?

## Phase 3 — Pick minimum sufficient test levels

Match your change to the pattern:

| Change kind | Levels |
| --- | --- |
| Pure helper / formatter | static + unit |
| Data-access / repository | static + unit + integration |
| New API endpoint | static + unit + integration + api |
| Auth / checkout / payment / dashboard | static + unit + integration + api + e2e |

See `references/e2e-testing.md` for when E2E is mandatory. Never mark an e2e-required flow as complete without running the browser test.

## Phase 4 — Execute

```
sandbox_create(workspace) → sandbox_id
    ↓
service_start(...)     # only if dependencies needed
program_run(...)       # only if the app itself is under test
    ↓
test_run(type=unit)
test_run(type=integration)
test_run(type=api)     # via http_request + assert
browser_run(...)       # if e2e
    ↓
report(results)
    ↓
sandbox_destroy(sandbox_id)
```

Collect every result. Do not aggregate manually. Feed each `test_run` / assertion result into `report`, and pass `sandbox_id` so the timeline is included.

Shortcuts:

- **Independent suites:** use `test_run_batch` instead of calling `test_run` sequentially.
- **Always set `parser`** when the framework has a machine-readable reporter (JUnit, Vitest/Jest JSON, Playwright JSON, `go test -json`, TAP), and `report_file` when it writes to a file. The report then lists every test case, and acceptance criteria can point at single cases. Commands per framework: [`references/framework-adapters.md`](references/framework-adapters.md#per-case-results--always-set-parser).
- **Response shape must not drift:** `assert { kind: "snapshot_matches", sandbox_id, name, actual }`. The first run records the baseline.
- **A contract file already exists** (`self-test.yaml`): `contract_run { path }` executes it and returns the report. Levels it declares but never exercises come back `not_run`.

## Phase 5 — Failure loop

See `references/failure-analysis.md`.

```
RUN → FAIL → inspect evidence (stdout/stderr/screenshot/logs)
           → identify root cause (code bug? test bug? env issue?)
           → modify implementation
           → rerun ONLY the failing test (fast)
           → rerun regression suite (broad)
```

Do not rerun the same failing test with no change; that's noise, and the retry budget will block it anyway.

If you suspect nondeterminism, measure it: `test_run { runs: 10, mode: "detect_flake" }` returns `flake.pass_rate` with one representative failure and one representative pass. Report a flaky test as flaky. A pass rate below 1.0 is not a pass.

For HTTP failures, correlate before guessing:

1. `http_request` returns `request_id`.
2. `log_search { service, request_id }` returns exactly the server log lines for that request.
3. Put the `request_id` on the failure (`failures: [{ message, request_id }]`) and `report` attaches the matching evidence as `related_evidence`.

## Phase 6 — Adversarial

For any non-trivial change, add hostile inputs. See `references/adversarial-testing.md`. At minimum try: empty, null, zero, negative, max, duplicate, malformed. For web flows: expired session, direct URL, double-submit, refresh mid-op. Beyond hand-picked inputs: property tests for pure logic with a clear invariant ([property-based-testing.md](references/property-based-testing.md)), fuzzing for untrusted-input parsers and public APIs ([fuzz-testing.md](references/fuzz-testing.md)), fault injection when the change touches a dependency, retry or timeout ([chaos-testing.md](references/chaos-testing.md)).

## Phase 7 — Report

Before reporting on a branch, compare with the last known-good run when one exists:

- `report_diff { base: "latest" | "<sha>", head: <report> }`
- A non-empty `regressions` list is a failure of your change, even if every test you added passes.
- After a verified green run on main, call `baseline_save`.
- For a ticket, `baseline_save` keys the run as `<ticket>@<branch>` and keeps `<ticket>@latest`. Compare with `report_diff { base: "<ticket>@latest" }`; `ac.regressions` lists criteria that stopped passing.


Call `report` with every `TestResult`. Then translate its JSON into the human-readable SELF-TEST REPORT block:

```
SELF-TEST REPORT
Build        PASS
Unit         PASS 42/42
Integration  PASS 18/18
API          PASS 12/12
E2E          PASS 5/5
Regression   PASS
Artifacts    - playwright-trace.zip
Final status PASS
```

If any level was skipped, mark it `NOT_RUN` with a reason, and set the final status to `PARTIALLY_VERIFIED`. Never round up.

## Golden rules

1. Evidence over assumptions. If you didn't see the exit code / HTTP status / screenshot, it didn't happen.
2. Deterministic assertions first (`assert` tool). Use LLM judgment only as `references/evidence.md` allows.
3. No production access. `checkProductionUrl` rejects prod hostnames by default; do not override.
4. One iteration = one change. Trace the failure, patch, rerun, note what changed.
5. Distinguish PASS / FAIL / NOT_RUN / BLOCKED / UNKNOWN in every report you give the user.

## Reference index

Deep dives, loaded on demand:

- **Tickets** — [`references/ticket-context.md`](references/ticket-context.md), [`references/ticket-writeback.md`](references/ticket-writeback.md)
- **Strategy** — [`references/test-strategy.md`](references/test-strategy.md), [`references/level-selection.md`](references/level-selection.md), [`references/test-contract.md`](references/test-contract.md)
- **Execution** — [`references/tool-cookbook.md`](references/tool-cookbook.md), [`references/framework-adapters.md`](references/framework-adapters.md), [`references/environment.md`](references/environment.md)
- **Kinds of testing** — [`references/e2e-testing.md`](references/e2e-testing.md), [`references/security-testing.md`](references/security-testing.md), [`references/performance-testing.md`](references/performance-testing.md), [`references/db-testing.md`](references/db-testing.md), [`references/adversarial-testing.md`](references/adversarial-testing.md), [`references/regression-testing.md`](references/regression-testing.md), [`references/regression-scope.md`](references/regression-scope.md)
- **Random, fuzz, chaos, mutation** — [`references/property-based-testing.md`](references/property-based-testing.md), [`references/fuzz-testing.md`](references/fuzz-testing.md), [`references/chaos-testing.md`](references/chaos-testing.md), [`references/mutation-testing.md`](references/mutation-testing.md)
- **Evidence & debugging** — [`references/evidence.md`](references/evidence.md), [`references/failure-analysis.md`](references/failure-analysis.md), [`references/browser-debugging.md`](references/browser-debugging.md), [`references/nondeterminism.md`](references/nondeterminism.md)
- **Discipline** — [`references/anti-patterns.md`](references/anti-patterns.md), [`references/scope-discipline.md`](references/scope-discipline.md), [`references/exit-criteria.md`](references/exit-criteria.md), [`references/output-style.md`](references/output-style.md), [`references/reporting.md`](references/reporting.md)
- **Failure modes** — [`references/tool-not-available.md`](references/tool-not-available.md), [`references/human-escalation.md`](references/human-escalation.md), [`references/memory-hooks.md`](references/memory-hooks.md)

## Checklists

- Before you start: [`checklists/pre-run.md`](checklists/pre-run.md)
- Before you finish: [`checklists/post-run.md`](checklists/post-run.md)
- Handing off / opening a PR: [`checklists/handoff.md`](checklists/handoff.md)

## Playbooks (task-shape → steps)

- [`playbooks/ticket.md`](playbooks/ticket.md) — self-test a ticket: detect → AC → scope → run → AC matrix
- [`playbooks/new-endpoint.md`](playbooks/new-endpoint.md) — add / modify HTTP endpoint
- [`playbooks/bug-repro.md`](playbooks/bug-repro.md) — reproduce-first bug fix
- [`playbooks/refactor.md`](playbooks/refactor.md) — behavior-preserving change
- [`playbooks/upgrade-dep.md`](playbooks/upgrade-dep.md) — bump a dependency
- [`playbooks/investigate-flake.md`](playbooks/investigate-flake.md) — chase intermittent failure
- [`playbooks/security-review.md`](playbooks/security-review.md) — auth / authz / injection / secrets

## Contract templates

- [`templates/self-test.yaml`](templates/self-test.yaml) — generic
- [`templates/self-test-endpoint.yaml`](templates/self-test-endpoint.yaml) — API endpoint
- [`templates/self-test-ui-flow.yaml`](templates/self-test-ui-flow.yaml) — browser journey
- [`templates/self-test-migration.yaml`](templates/self-test-migration.yaml) — DB migration
- [`templates/self-test-bugfix.yaml`](templates/self-test-bugfix.yaml) — bugfix (reproduce-first)
- [`templates/self-test-ticket.yaml`](templates/self-test-ticket.yaml) — ticket with acceptance criteria (contract v3)
- [`templates/report.md`](templates/report.md) — final message shape
- [`templates/failure-analysis.md`](templates/failure-analysis.md) — triage note

## Workflows (declarative plans)

See [`workflows/README.md`](workflows/README.md) for the format. Ready-made:

- [`workflows/full-verification.yaml`](workflows/full-verification.yaml)
- [`workflows/api-only.yaml`](workflows/api-only.yaml)
- [`workflows/bugfix.yaml`](workflows/bugfix.yaml)
- [`workflows/refactor.yaml`](workflows/refactor.yaml)
- [`workflows/upgrade-dep.yaml`](workflows/upgrade-dep.yaml)
- [`workflows/security-pass.yaml`](workflows/security-pass.yaml)
- [`workflows/flake-hunt.yaml`](workflows/flake-hunt.yaml)
- [`workflows/ci-mirror.yaml`](workflows/ci-mirror.yaml)
- [`workflows/chaos.yaml`](workflows/chaos.yaml)
