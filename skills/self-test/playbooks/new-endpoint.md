# Playbook — Add a new HTTP endpoint

Use when the task is "add / modify an HTTP endpoint" (REST, JSON-RPC, GraphQL mutation, gRPC method).

## Contract

Copy `templates/self-test-endpoint.yaml`. Fill in the endpoint name, invariants, adversarial cases.

## Steps

1. **Detect**
   - Read the manifests and run `test_discover { workspace }` — confirm framework, test runner.
   - Read the existing endpoint handlers to match style (routing, validation, error shape).

2. **Sandbox up**
   - `sandbox_create { workspace }`. Retain `sandbox_id`.

3. **Static**
   - `test_run { type: "unit", command: "<repo typecheck command>" }` before touching anything, to establish a baseline. Should be green.

4. **Implement**
   - Edit files locally per the codebase's pattern.
   - Add unit tests for the pure logic (validation, formatting) FIRST, red then green.

5. **Dependencies**
   - `service_start { name: "postgres", kind: "compose", composeService: "postgres" }` (or SQLite / Redis / whatever).

6. **Boot the app**
   - `program_run { command: "<start command>", port: <n>, healthcheck: "http://localhost:<n>/health", timeout_seconds: 30 }`.

7. **Unit level**
   - `test_run { type: "unit", command: "<test cmd filtered to changed module>" }`.

8. **Integration level** (if repo has it)
   - `test_run { type: "integration", command: "<repo integration cmd>" }`.

9. **API level — happy path**
   - `http_request { method, url, body }` with a realistic valid payload.
   - `assert http_status 2xx`.
   - `assert json_path` on the response shape.
   - Optional: `db_query` (or `command_run psql`) to confirm side effect.

10. **API level — adversarial**

- Loop through the contract's `adversarial_cases`. One `http_request` + `scripts/evidence assert` per.

11. **Regression scope**

- Grep for callers of the changed handler / helper. Run their tests.

12. **Report**

- `scripts/evidence report` with `{ results, evidence, notes }`.

13. **Teardown**

- `program_stop`, `service_stop`, `sandbox_destroy`.

14. **Final message**

- Per `templates/report.md` and `references/output-style.md`.

## Gotchas

- New endpoint but no auth check → security level FAIL. Do not close out without adding one.
- Endpoint returns 500 on bad input → wrong; it should return 400 with a specific error code.
- Endpoint hangs on missing dependency → your healthcheck should have caught this; add a healthcheck if missing.
