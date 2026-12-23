# MCP Tools

All tools live under `apps/mcp-server/src/tools/*.ts` and are registered in `src/tool-registry.ts`. Each one has a Zod input schema, which `tools/list` exposes as JSON Schema with descriptions, and each returns JSON.

Every call goes through `callTool`, which does three things:

- counts and times the call (Prometheus metrics);
- for sandbox-scoped calls, appends `{tool, input_hash, exit_status, duration_ms}` to `<artifacts>/<sandbox>/audit.log`, where the raw input is hashed, never stored;
- records `tool_started` / `tool_finished` on the sandbox timeline.

## Tools

> The server only executes. Tools that interpreted evidence were removed; see [Removed tools](#removed-tools).

| Tool                                              | Purpose                                                                                                                                                                                                         |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `test_discover`                                   | Enumerate test files for the detected (or given) framework, plus a filter example.                                                                                                                              |
| `sandbox_create`                                  | Create a sandbox. Inputs: `runtime`, `network`, `allowHosts` (wildcards and presets), `ports` (docker), `cache`, `egressProxy`, `timeoutSeconds`. Returns `sandbox_id`, `egress_proxy`, `artifacts_dir`.        |
| `sandbox_destroy`                                 | Stop services, programs, container and proxy. Returns `egress_denials`.                                                                                                                                         |
| `command_run`                                     | Run a shell command (policy, timeout, workspace-confined `cwd`, scrubbed env, redacted output).                                                                                                                 |
| `program_run` / `program_stop`                    | Long-lived program with optional healthcheck. On the docker runtime it runs _inside_ the container.                                                                                                             |
| `service_start` / `service_stop` / `service_logs` | Dependency services (`process`, `docker`, `compose`). `service_logs { request_id }` filters to one request.                                                                                                     |
| `test_run`                                        | Run a test command. See [test_run options](#test_run-options) below.                                                                                                                                            |
| `test_run_batch`                                  | Run independent tests concurrently (`parallelism`, defaulting to the sandbox CPU limit). Results come back in input order with `wall_ms`.                                                                       |
| `http_request`                                    | HTTP with the production guard and the allowlist. Injects `x-request-id` (or your `request_id_header`) and returns it as `request_id`.                                                                          |
| `browser_run`                                     | Playwright step DSL. Screenshots, console, network errors, trace. URLs are policy-checked and sub-resources go through the egress proxy.                                                                        |
| `browser_install`                                 | Install Playwright browsers.                                                                                                                                                                                    |
| `assert`                                          | Snapshot assertions only: `snapshot_matches` / `snapshot_update` (`sandbox_id`, `name`, `actual`). Value assertions: `scripts/evidence assert`.                                                                 |
| `log_search`                                      | Search a service's logs by `pattern` (regex or substring) and/or `request_id`.                                                                                                                                  |
| `db_query`                                        | Parameterized SQL on a SQLite file inside the workspace. Refuses prod-looking paths.                                                                                                                            |
| `coverage_report`                                 | Parse istanbul / Go coverprofile / lcov into a per-file summary.                                                                                                                                                |
| `kafka_produce` / `kafka_consume`                 | Bounded Kafka I/O. Brokers are checked against the allowlist.                                                                                                                                                   |
| `timeline_get`                                    | Ordered, monotonic sandbox events (`sandbox_created`, `process_started`, `healthcheck_passed`, `http_request`/`http_response`, `browser_step`, `test_*`, `egress_denied`, …). Filter with `kinds`, `since_seq`. |

### test_run options

- `runs` + `mode`:
  - `first` stops at the first pass and marks the result flaky if earlier runs failed.
  - `all` requires every run to pass.
  - `detect_flake` returns `flake.pass_rate` plus a representative failing run and a representative passing run.
- `parser` (`junit`, `vitest`, `jest`, `playwright`, `gotest`, `tap`) together with `report_file` produces one `TestResult` per test case in `cases`. With a `parser`, exit code 0 alone is not a pass:
  - nothing parsed, unreadable output, or a `report_file` this run did not write: `unknown`, with the reason in `parse_error`;
  - every case skipped: `not_run`;
  - a case that passed only after a retry (Playwright `flaky`): the result is marked `flaky`.
- The retry budget blocks the 4th identical (command, cwd) call within 60s, returning `status: blocked, reason: retry_budget_exceeded…`.

### report output

Produced by `scripts/evidence report` / `runproof evidence report` (and `runproof run`), not by the server.

- `status`: `failed` if anything failed. It is `partially_verified` if anything was not_run, blocked, unknown, flaky, or if nothing ran at all.
- `summary` (with `flaky` and `llm_judgments`) and a `cases` summary.
- `failures[].related_evidence`: evidence that shares a `request_id` with the failure.
- `timeline`, included when you pass `sandbox_id`.
- `coverage`, when attached.
- `ticket`, echoed back when you pass it (`key`, `summary`, `epic`, `related`, `sources[]` saying where the AC came from).
- `ac_matrix` + `ac_summary`, when you pass `ac[]`. Each AC lists `covered_by` refs: a result `id`, or `<result id>::<case name>` for one parsed test case. The status of each AC is derived from those refs, never declared:
  - `passed`: every ref resolved and passed (a flaky pass counts as `unknown`).
  - `failed` / `not_run` / `blocked` / `unknown`: the worst status among the refs.
  - `manual`: no automated ref, or an automated part plus a declared manual part (`manual.reason` is required).
  - `n_a`: declared with `not_applicable.reason`.
  - `not_covered`: no refs and nothing declared.
  - `unresolved_ref`: a ref that matches no result or case (catches typos).
  - An AC may carry `llm_judgment` (`semantic_evaluate` verdict). On its own it yields `manual`, never `passed`; a `fail`/`unclear` verdict on top of passing checks yields `unknown`.

  If any AC is not `passed` or `n_a`, the final `status` is at most `partially_verified`.

## Assertion kinds

Evaluated by `scripts/evidence assert` (`@runproof/evidence`); the server's `assert` tool takes only the two snapshot kinds.

`equals`, `not_equals`, `contains`, `matches` (regex), `json_schema`, `http_status`, `json_path`, `exit_code`, `stdout_contains`, `stdout_not_contains`, `snapshot_matches`, `snapshot_update`.

Every value kind except `json_schema` needs `expected`; without it the assertion fails. `json_schema` validates with Ajv (draft-07, or 2020-12 when `$schema` says so). A keyword or format it cannot enforce fails the assertion instead of being ignored.

The snapshot kinds work like this:

- The first run writes `.sandbox/snapshots/<name>.snap` and passes with `created: true`.
- A mismatch returns a unified `diff`.
- Objects are serialized with sorted keys, so key order never causes a false diff.

## Test result statuses

`passed` | `failed` | `not_run` | `blocked` | `unknown`. The agent must preserve these. Never round `not_run` up to `passed`.

## Contract format (v2)

See `examples/contracts/orders-api-v2.yaml` and `apps/mcp-server/src/contract/schema.ts`.

## Contract format (v3, ticket-first)

See `examples/contracts/ticket-v3.yaml`. v3 adds:

- `ticket` (`key`, `summary`, `epic`, `related`) and `sources[]` (where the AC came from).
- `ac[]`: `id` (`AC-n`), `criterion`, optional `manual` / `not_applicable` with a `reason`.
- `covers` on any step: AC ids it verifies, or `{ ac, case }` for one parsed test case.

The loader rejects a `covers` entry naming an undeclared AC, duplicate AC ids, and v3 fields under `version: 1|2`. A covering step that was skipped (`stop_on_failure`) counts as `not_run`. One that ran but asserted nothing (a `command` without `expect_exit`) counts as `unknown`. `contract_run` passes the result to `report` as `ticket` + `ac`, so the output has `ac_matrix`.

Step kinds:

`command` (`expect_exit`; without it a non-zero exit still fails, and a success adds no check), `test`, `http` (`expect.status/json_path/body_contains/headers/max_duration_ms`), `assert`, `snapshot`, `file_assert`, `service_start` and `program_start` (fail when nothing is running afterwards), `service_stop`, `program_stop` (`ref`), `browser`, `log_search` (`expect_matches`), `wait`.

Placeholders:

- `${vars.x}`, `${env.X}` and `${steps.<id>.<path>}` are supported.
- A value that is exactly one placeholder keeps its type (number, object, …).
- An unresolved placeholder makes that step `blocked` instead of silently sending a wrong value.

## MCP client config

Generate it:

```bash
node apps/cli/dist/index.js install-config <claude|claude-code|cursor|windsurf|vscode> [--docker] [--dry-run]
```

Or write it by hand:

```json
{
  "mcpServers": {
    "runproof": { "command": "node", "args": ["<repo>/apps/mcp-server/dist/server.js"] }
  }
}
```

VS Code uses `{"servers": {"runproof": {"type": "stdio", …}}}` in `.vscode/mcp.json`. For the Docker variant, see [docker.md](docker.md).

## Config env vars

| Variable                                            | Default                       | Purpose                                                                              |
| --------------------------------------------------- | ----------------------------- | ------------------------------------------------------------------------------------ |
| `RUNPROOF_RUNTIME`                              | `process`                     | default runtime                                                                      |
| `RUNPROOF_TIMEOUT`                              | `300`                         | default command timeout (s)                                                          |
| `RUNPROOF_ARTIFACTS_DIR`                        | `.sandbox/artifacts`          | relative to the workspace                                                            |
| `RUNPROOF_NETWORK_MODE`                         | `restricted`                  | `none` / `restricted` / `open`                                                       |
| `RUNPROOF_ALLOW_HOSTS`                          | —                             | comma list; `*.example.com`; presets `@package-registries`, `@github`, `@playwright` |
| `RUNPROOF_ALLOW_PROD`                           | —                             | `1` lifts the production guard (http_request, browser_run, egress proxy)             |
| `RUNPROOF_EGRESS_PROXY`                         | `1`                           | per-sandbox allowlist proxy when `restricted`                                        |
| `RUNPROOF_PROXY_BIND`                           | `127.0.0.1`                   | proxy listen address                                                                 |
| `RUNPROOF_PROXY_CONTAINER_HOST`                 | `host.docker.internal`        | proxy host as seen from docker sandboxes                                             |
| `RUNPROOF_ENV_SCRUB`                            | `1`                           | `0` passes credential-looking host env vars through                                  |
| `RUNPROOF_ENV_PASSTHROUGH`                      | —                             | comma list of env var names to keep despite scrubbing                                |
| `RUNPROOF_REDACT_PATTERNS`                      | —                             | `<name>::<regex>[;…]` extra output redaction patterns                                |
| `RUNPROOF_RETRY_BUDGET`                         | `3`                           | identical `test_run` calls per window                                                |
| `RUNPROOF_RETRY_WINDOW_SECONDS`                 | `60`                          | retry budget window                                                                  |
| `RUNPROOF_CACHE` / `RUNPROOF_CACHE_DIR`     | `1` / `~/.cache/runproof` | shared package-manager caches (docker runtime)                                       |
| `RUNPROOF_DOCKER_IMAGE`                         | `runproof-sandbox:latest`         | sandbox image                                                                        |
| `RUNPROOF_HOST_PATH_MAP`                        | —                             | `/server/path=/host/path;…` when the server runs in a container                      |
| `RUNPROOF_DOCKER_PUBLISH_HOST`                  | `127.0.0.1`                   | interface for `sandbox_create.ports`                                                 |
| `RUNPROOF_DOCKER_MATCH_USER`                    | `1`                           | run sandbox containers as the invoking uid:gid (Linux)                               |
| `RUNPROOF_SECCOMP_PROFILE`                      | —                             | seccomp JSON (e.g. `docker/sandbox/seccomp-hardened.json`)                           |
| `RUNPROOF_METRICS_PORT` / `_HOST`               | — / `127.0.0.1`               | Prometheus `/metrics` endpoint                                                       |
| `RUNPROOF_LLM_BASE_URL` / `_API_KEY` / `_MODEL` | —                             | OpenAI-compatible endpoint for `semantic_evaluate`                                   |

## Metrics

With `RUNPROOF_METRICS_PORT` set, the server exposes these series:

- `runproof_tool_calls_total{tool,status}`
- `runproof_tool_duration_seconds{tool}` (histogram)
- `runproof_policy_denials_total{kind}`, where `kind` is one of `command`, `filesystem`, `network`, `production_url`, `egress`, `retry_budget`
- `runproof_sandboxes_live`, `runproof_processes_live`, `runproof_services_live`

## Removed tools

Removed in 0.5.0 (deprecated in #37). The server answers `unknown tool` for them.

| Tool                   | Use instead                                                                                                                            |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `assert` (value kinds) | `scripts/evidence assert`. `snapshot_matches` / `snapshot_update` stay on `assert`, because they read and write the sandbox workspace. |
| `file_assert`          | `command_run` to read the file, then `scripts/evidence assert`                                                                         |
| `report`               | `scripts/evidence report`; pass `timeline_get` output as `timeline`                                                                    |
| `report_diff`          | `scripts/evidence report-diff`                                                                                                         |
| `baseline_save`        | `scripts/evidence baseline-key`, then `command_run` to write `.sandbox/history/<key>.json`                                             |
| `ac_extract`           | `scripts/evidence extract-ac`                                                                                                          |
| `ticket_detect`        | `command_run` (`git branch --show-current`, `git log`) for the texts, then `scripts/evidence detect-ticket`                            |
| `scope_from_changes`   | `command_run` (`git diff --name-status`) and `test_discover` for the inputs, then `scripts/evidence scope`                             |
| `project_detect`       | `test_discover` plus `command_run` to read the manifests; the agent classifies them                                                    |
| `semantic_evaluate`    | No tool. The agent judges narrative criteria itself and records the result as `llm_judgment` evidence.                                 |
| `contract_run`         | A Skill workflow (`workflows/*.yaml`) driving executor tools, then `scripts/evidence report`. The CLI keeps `runproof run`.        |

`scripts/evidence` is `skills/self-test/scripts/evidence`, a shim for `runproof evidence` ([scripts/README.md](../skills/self-test/scripts/README.md)).
