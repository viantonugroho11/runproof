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
- `parser` (`junit`, `vitest`, `jest`, `playwright`, `gotest`, `tap`) together with `report_file` produces one `TestResult` per test case in `cases`.
- The retry budget blocks the 4th identical (command, cwd) call within 60s, returning `status: blocked, reason: retry_budget_exceeded…`.

### report output

Produced by `scripts/evidence report` / `ai-self-test evidence report` (and `ai-self-test run`), not by the server.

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

Evaluated by `scripts/evidence assert` (`@ai-self-test/evidence`); the server's `assert` tool takes only the two snapshot kinds.

`equals`, `not_equals`, `contains`, `matches` (regex), `json_schema`, `http_status`, `json_path`, `exit_code`, `stdout_contains`, `stdout_not_contains`, `snapshot_matches`, `snapshot_update`.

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

`command` (`expect_exit`), `test`, `http` (`expect.status/json_path/body_contains/headers/max_duration_ms`), `assert`, `snapshot`, `file_assert`, `service_start`, `service_stop`, `program_start`, `program_stop` (`ref`), `browser`, `log_search` (`expect_matches`), `wait`.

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
    "ai-self-test": { "command": "node", "args": ["<repo>/apps/mcp-server/dist/server.js"] }
  }
}
```

VS Code uses `{"servers": {"ai-self-test": {"type": "stdio", …}}}` in `.vscode/mcp.json`. For the Docker variant, see [docker.md](docker.md).

## Config env vars

| Variable                                            | Default                       | Purpose                                                                              |
| --------------------------------------------------- | ----------------------------- | ------------------------------------------------------------------------------------ |
| `AI_SELF_TEST_RUNTIME`                              | `process`                     | default runtime                                                                      |
| `AI_SELF_TEST_TIMEOUT`                              | `300`                         | default command timeout (s)                                                          |
| `AI_SELF_TEST_ARTIFACTS_DIR`                        | `.sandbox/artifacts`          | relative to the workspace                                                            |
| `AI_SELF_TEST_NETWORK_MODE`                         | `restricted`                  | `none` / `restricted` / `open`                                                       |
| `AI_SELF_TEST_ALLOW_HOSTS`                          | —                             | comma list; `*.example.com`; presets `@package-registries`, `@github`, `@playwright` |
| `AI_SELF_TEST_ALLOW_PROD`                           | —                             | `1` lifts the production guard (http_request, browser_run, egress proxy)             |
| `AI_SELF_TEST_EGRESS_PROXY`                         | `1`                           | per-sandbox allowlist proxy when `restricted`                                        |
| `AI_SELF_TEST_PROXY_BIND`                           | `127.0.0.1`                   | proxy listen address                                                                 |
| `AI_SELF_TEST_PROXY_CONTAINER_HOST`                 | `host.docker.internal`        | proxy host as seen from docker sandboxes                                             |
| `AI_SELF_TEST_ENV_SCRUB`                            | `1`                           | `0` passes credential-looking host env vars through                                  |
| `AI_SELF_TEST_ENV_PASSTHROUGH`                      | —                             | comma list of env var names to keep despite scrubbing                                |
| `AI_SELF_TEST_REDACT_PATTERNS`                      | —                             | `<name>::<regex>[;…]` extra output redaction patterns                                |
| `AI_SELF_TEST_RETRY_BUDGET`                         | `3`                           | identical `test_run` calls per window                                                |
| `AI_SELF_TEST_RETRY_WINDOW_SECONDS`                 | `60`                          | retry budget window                                                                  |
| `AI_SELF_TEST_CACHE` / `AI_SELF_TEST_CACHE_DIR`     | `1` / `~/.cache/ai-self-test` | shared package-manager caches (docker runtime)                                       |
| `AI_SELF_TEST_DOCKER_IMAGE`                         | `aist-sandbox:latest`         | sandbox image                                                                        |
| `AI_SELF_TEST_HOST_PATH_MAP`                        | —                             | `/server/path=/host/path;…` when the server runs in a container                      |
| `AI_SELF_TEST_DOCKER_PUBLISH_HOST`                  | `127.0.0.1`                   | interface for `sandbox_create.ports`                                                 |
| `AI_SELF_TEST_DOCKER_MATCH_USER`                    | `1`                           | run sandbox containers as the invoking uid:gid (Linux)                               |
| `AI_SELF_TEST_SECCOMP_PROFILE`                      | —                             | seccomp JSON (e.g. `docker/sandbox/seccomp-hardened.json`)                           |
| `AI_SELF_TEST_METRICS_PORT` / `_HOST`               | — / `127.0.0.1`               | Prometheus `/metrics` endpoint                                                       |
| `AI_SELF_TEST_LLM_BASE_URL` / `_API_KEY` / `_MODEL` | —                             | OpenAI-compatible endpoint for `semantic_evaluate`                                   |

## Metrics

With `AI_SELF_TEST_METRICS_PORT` set, the server exposes these series:

- `aist_tool_calls_total{tool,status}`
- `aist_tool_duration_seconds{tool}` (histogram)
- `aist_policy_denials_total{kind}`, where `kind` is one of `command`, `filesystem`, `network`, `production_url`, `egress`, `retry_budget`
- `aist_sandboxes_live`, `aist_processes_live`, `aist_services_live`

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
| `contract_run`         | A Skill workflow (`workflows/*.yaml`) driving executor tools, then `scripts/evidence report`. The CLI keeps `ai-self-test run`.        |

`scripts/evidence` is `skills/self-test/scripts/evidence`, a shim for `ai-self-test evidence` ([scripts/README.md](../skills/self-test/scripts/README.md)).
