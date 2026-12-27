# Changelog

All notable changes to this project are documented here. Format loosely follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow [SemVer](https://semver.org/).

## [Unreleased]

### Security

- Clear every `pnpm audit --prod` finding. pnpm overrides raise `hono`, `@hono/node-server`, `qs`, `fast-uri` and `ip-address` to patched versions; Dependabot could not update these transitive packages.
- Development only: vite `^6.4.6` everywhere, including under VitePress, which pulled in the vulnerable vite 5 and esbuild 0.21. Also patches `source-map-js`, `semver` and `@vitest/mocker`.

## [0.5.0] — 2026-12-27

The project is now **runproof**, the MCP server only executes, and a run passes only with evidence. This release has breaking changes: read Renamed, Removed and Security before upgrading, because some runs that used to pass will not.

### Renamed (breaking)

- The project is now **runproof** (was ai-self-test). Update anything that used the old names:
  - npm scope `@ai-self-test/*` → `@runproof/*`; CLI binary `ai-self-test` → `runproof`.
  - MCP server name `ai-self-test` → `runproof`. Re-run `runproof install-config <client>` so the client config uses the new key.
  - Env vars `AI_SELF_TEST_*` and `AIST_*` → `RUNPROOF_*`. Old names are no longer read.
  - Prometheus metrics `aist_*` → `runproof_*`; sandbox image `aist-sandbox` → `runproof-sandbox`.
  - The PR comment marker is now `<!-- runproof -->`, so the Action posts a fresh comment instead of updating one left by an older version.

### Removed (breaking)

- The MCP server only executes now. Ten logic-only tools are removed: `report`, `report_diff`, `baseline_save`, `ac_extract`, `ticket_detect`, `scope_from_changes`, `project_detect`, `file_assert`, `semantic_evaluate`, `contract_run`. `assert` keeps only `snapshot_matches` / `snapshot_update`; value kinds moved to `scripts/evidence assert`. The server has 21 tools. Replacements: [docs/mcp-tools.md#removed-tools](docs/mcp-tools.md#removed-tools). Steps 5–6 of [docs/rfc-thin-mcp.md](docs/rfc-thin-mcp.md), done ahead of 1.0.
- `AI_SELF_TEST_LEGACY_TOOLS` (added in this release cycle) is gone with the tools it hid.
- `ai-self-test detect` (it printed `project_detect`). Use `test_discover`, or read the manifests.
- `@ai-self-test/mcp-server` no longer exports `report`, `runContract*`, `ContractSchema`, `fileAssert`, `assertTool` and the other removed tools. It exports `assertSnapshot`.

### Security

- `http_request` applies the allowlist and the production guard to every redirect hop. An allowed host could redirect it anywhere. `Authorization` and `Cookie` are dropped when the origin changes.
- `healthcheck` URLs go through the same policy (loopback is always allowed). They were not checked at all.
- Symlinks can no longer lead `report_file`, `coverage_report`, `db_query`, `cwd` or snapshots out of the workspace.
- `db_query` refuses `ATTACH` and `VACUUM INTO`, and no longer mistakes `products` for production.
- Command timeouts kill the whole process tree, also inside docker sandboxes. Before, a child process could hold the call open past its timeout and keep running.
- The command policy catches other spellings of `rm -rf /`, and `.env` or SSH key references anywhere in the command. This also refuses `node --env-file=.env …`; `.env.test` and `.env.example` are allowed.
- **Changed status:** a command refused by policy is `blocked`, as documented, instead of `failed`.
- Bump `@modelcontextprotocol/sdk` to `^1.32.2` and `undici` to `^6.29.2`. Pin the transitive `cross-spawn` to `^7.1.0` and `body-parser` to `^2.4.0` through pnpm overrides. This clears the high and critical `pnpm audit --prod` findings, including zod GHSA-mrhx-c7xc-m3w5.
- Upgrade zod 3 → `^4.6.7` (GHSA-mrhx-c7xc-m3w5 has no 3.x fix). MCP tool input schemas are now generated with zod's own `z.toJSONSchema` (draft-07, input side), which replaces the hand-written converter that read zod 3 internals. Object-typed config defaults use `.prefault({})`, so nested field defaults still apply.

### Fixed: runs that passed without evidence

Some runs that used to report `passed` will now report `failed` or `partially_verified`.

- `test_run` with a `parser` no longer passes on exit code 0 alone. No parsed cases, unreadable output or a stale `report_file` give `unknown`; all cases skipped gives `not_run`.
- With `runs` > 1, cases come from the attempt being reported, not from whichever run wrote `report_file` last.
- Parsers read the full output. Output over 200,000 characters used to be cut first, losing the cases at the end.
- A Playwright `flaky` case marks its result flaky, so the report is at most `partially_verified` and an AC it covers is `unknown`.
- A contract `command` step without `expect_exit` fails when the command exits non-zero. For a command that may fail, set `expect_exit` or append `|| true`.
- `json_schema` enforces the whole schema (Ajv) instead of only types, `properties`, `required` and `items`. Unknown keywords and formats fail the assertion.
- Value assertions without `expected` fail instead of matching a missing value.
- `flip`, `report-diff` and AC refs use the worst status when several cases share a name.
- The TAP parser keeps cases whose name contains `#`; the JUnit parser handles a raw `>` in attributes.
- A contract fails when `service_start` or `program_start` does not start: a failed `docker run` or `docker compose up`, or a program that exits right away. It used to be silent.
- `service_start` waits for `healthcheck` with `kind: docker` and `kind: compose` too. It was accepted and ignored.
- `report_file` and `coverage_report` work with files under `.sandbox/` in docker sandboxes, where that directory exists only inside the container.
- Commands in docker sandboxes can write to `.sandbox/`; the image's non-root user got `Permission denied`.
- CI runs the `@runproof/evidence` tests.

### Added

- `runproof evidence <command>`: Skill-side evidence scripts built on `@runproof/evidence`. The commands are `extract-ac`, `detect-ticket`, `scope`, `parse-results`, `assert`, `report`, `report-diff` and `baseline-key`. Each one reads JSON or raw output from `--in` or stdin and writes JSON to stdout. Exit codes: `0` ok, `1` the verdict failed, `2` bad input. `skills/self-test/scripts/evidence` is a shim that calls the CLI from `PATH`, or from the checkout the skill was installed from. Step 2 of [docs/rfc-thin-mcp.md](docs/rfc-thin-mcp.md).
- `runproof evidence flip` checks that a test failed before the change and passes after it, so a test that never could fail is not counted as proof.

### Changed (CLI)

- `runproof run` starts the MCP server as a child process and executes every contract step through MCP tool calls; verdicts come from `@runproof/evidence`. Contracts therefore get exactly the server's policies and schema validation. The contract schema and runner moved to `apps/cli/src/contract/`.
- The CLI imports nothing from the server except its config loader, now a public subpath export: `@runproof/mcp-server/config`.
- Contract `env` values may be numbers (e.g. `${vars.port}`); the runner turns them into strings before calling a tool.
- The contract `file_assert` step is checked by the CLI, confined to the workspace with symlinks resolved.
- `BrowserStepSchema` moved to `@runproof/evidence`, shared by `browser_run` and the contract schema.

### Changed (Skill)

- The self-test Skill no longer calls the deprecated tools. `SKILL.md`, the 9 workflows, the playbooks, references and checklists now split the work in two. MCP executor tools run things. `scripts/evidence` interprets the results: assert, report, report-diff, extract-ac, detect-ticket and scope. Step 4 of [docs/rfc-thin-mcp.md](docs/rfc-thin-mcp.md).
- Workflows gain a `script:` step type (`script: evidence <command>`, with `args` sent as JSON on stdin) beside `tool:`.
- `runproof evidence report-diff --base <file> --head <file>` reads saved reports directly, including the `{ report, ... }` files written by the old `baseline_save` tool.

### Changed

- Pure evidence logic now lives in a new workspace package, `@runproof/evidence` (`packages/evidence`): result parsers, assertions, unified diff, AC matrix, AC extraction, ticket key ranking, test scoping, report diff and final report composition (`buildReport`; the `report` tool now only adds the sandbox timeline). The MCP server imports it. Tool names, schemas and behaviour are unchanged. This is step 1 of [docs/rfc-thin-mcp.md](docs/rfc-thin-mcp.md).
- Root `pnpm build` builds `packages/*` before `apps/*`. CI, the GitHub Action and the MCP server Dockerfile use it.

## [0.4.0] — 2026-09-29

Ticket-first verification, CI fixed on `main`, safer client setup. This is the first release published as a tag. `v0.3.0` was never tagged, because its GitHub Action could not install pnpm.

### Added

- `ai-self-test run --var key=value` (repeatable) and `contract_run { vars }` override a contract's `vars`, for example to pick a free port in CI.
- `ai-self-test install-skill <cursor|claude|codex|agents> [--copy]` installs the skill where each agent auto-discovers it. It is a symlink by default and never clobbers a foreign skill.
- `ticket_detect` — detect the ticket key from hints, branch, commits and the open PR, with confidence and a clarifying question when ambiguous (#4). (apps/mcp-server/src/tools/ticket-detect.ts)
- Skill: `playbooks/ticket.md` (detect → resolve AC with Jira → Confluence → user fallback → scope → run → AC matrix → report) and `references/ticket-context.md` (fields, Confluence fallback, AC ids, source citation). `SKILL.md` routes ticket tasks to the playbook (#5).
- `scope_from_changes` — derive the self-test scope from the git diff plus ticket key/keywords: changed files, feature directories, related tests with reasons, and test commands with parsers (#6). (apps/mcp-server/src/tools/scope-from-changes.ts)
- `report` accepts `ticket` and `ac[]` and returns `ac_matrix` + `ac_summary`: a derived status per acceptance criterion (`passed`, `failed`, `manual`, `n_a`, `not_covered`, `unresolved_ref`, …). An AC that is not verified caps the final status at `partially_verified`. The CLI summary prints the ticket and the AC rows (#7). (apps/mcp-server/src/testing/ac-matrix.ts)
- Contract v3: `ticket`, `sources`, `ac[]` and per-step `covers` (AC id or `{ ac, case }`). Undeclared AC in `covers` are rejected at load time; `contract_run` returns the AC matrix. Example `examples/contracts/ticket-v3.yaml`, template `skills/self-test/templates/self-test-ticket.yaml` (#8).
- `ac_extract` — deterministic acceptance-criteria extraction (GWT, checklist, list, table) from markdown, Confluence storage or ADF, with stable `AC-n` ids and the lines it could not parse (#9). (apps/mcp-server/src/tools/ac-extract.ts)
- Per-case results by default: the skill always passes `parser` (reporter commands per framework in `references/framework-adapters.md`), and `report` adds a note when an AC is covered only by a whole suite with no per-case results (#10).
- Skill: `references/ticket-writeback.md` — opt-in Jira comment / QA-field write-back: confirm every write, never transition, comment template built from `ac_matrix` (#12).
- Per-ticket baselines: `baseline_save` defaults the key to `<ticket>@<branch>` and keeps `<ticket>@latest`; `report_diff` compares AC matrices (`ac.regressions`, `fixed`, `criterion_changed`, …) and counts AC regressions in `has_regressions` (#13).
- AC may carry an `llm_judgment` from `semantic_evaluate` for narrative criteria. It never makes an AC pass by itself (`manual`), and a `fail`/`unclear` verdict on top of passing checks makes the AC `unknown` (#14).

### Fixed

- `program_stop` / `service_stop` only signalled the wrapper `sh`, so the real program could keep running and hold its port. Stops now signal the whole process group, on both runtimes.
- Examples and tests used quoted `node --test "tests/*.test.js"` globs, which Node 20 does not expand.
- `install-config` wrote the backup of a client config (often holding API tokens) with `0644`. The original file mode (e.g. `0600`) is now kept on both the backup and the rewritten file, and new files are created `0600`.
- `install-config` wrote a bare `"node"` command. GUI clients such as Cursor and Claude Desktop do not load the shell PATH, so nvm/asdf/volta installs were not found. It now writes the absolute Node path.

### Documentation

- Skill: references for property-based (random) testing, fuzzing, chaos / fault injection and mutation testing; concrete concurrency / race procedure in `adversarial-testing.md`; new `workflows/chaos.yaml` (stop dependency → assert degraded → restart → assert recovery).
- How to choose between `browser_run` and the project's Playwright suite, where each browser runs (host vs sandbox vs MCP image), and what to report: runner, port/base URL, stubbed services (#11).

## [0.3.0] — 2026-09-28

Completes every item in `docs/roadmap.md`, fixes several security gaps found in review, and makes the toolkit usable when the agent and/or the MCP server run inside Docker.

### Security fixes

- **GitHub Action.**
  - Inputs were interpolated straight into bash (script injection); they now go through `env`.
  - The action built and ran from the _caller's_ checkout, so it failed in any other repository; it now uses `github.action_path`.
  - A failing contract exited before the step summary was written.
- **File tools could read outside the workspace.** `file_assert` (whose `equals` echoed the content back), `db_query` and `coverage_report` accepted absolute paths such as `~/.ssh/id_rsa`. All paths are now confined to the workspace, and the `cwd` of commands is too.
- **Prefix bug.** `isPathAllowed` used string-prefix matching, so `/ws/app-evil` counted as inside `/ws/app`. It is now segment-aware.
- **Host credentials leaked into sandboxes.** Sandboxed commands inherited `GITHUB_TOKEN`, `AWS_*` and similar. Credential-looking env vars are now scrubbed (`AI_SELF_TEST_ENV_PASSTHROUGH` to keep some).
- **Shell injection in `service_start`.** Env values, image, ports, compose file and service names were concatenated into shell strings unquoted. They are now POSIX-quoted.
- **`browser_run` ignored the network allowlist and the production guard.** Every URL is now checked, and sub-resources go through the egress proxy.
- **`AI_SELF_TEST_ALLOW_PROD` was documented but never honoured by `http_request`.** It is now honoured.
- **Docker runtime.**
  - `program_run` silently ran on the **host** even for docker sandboxes; it now runs inside the container, with published ports and pidfile-based stop.
  - Env values passed to `docker exec` were visible in `ps`; they are not any more.
- **The egress proxy crashed on client resets** (unhandled `ECONNRESET`).

### Added

- **Egress proxy (4.2).** A per-sandbox allowlist proxy for everything a restricted sandbox spawns (`curl`, package managers, browsers). Allowlist wildcards (`*.example.com`) and presets (`@package-registries`, `@github`, `@playwright`).
- **Snapshot assertions (2.2).** `assert` kinds `snapshot_matches` / `snapshot_update`, deterministic serialization, unified diff.
- **Timeline recorder (2.3).** Monotonic per-sandbox events, mirrored to `timeline.jsonl`; `timeline_get`; `report.timeline`.
- **Trace correlation (2.4).**
  - `http_request` injects and returns `x-request-id`.
  - `log_search` and `service_logs` filter by `request_id`.
  - `report.failures[].related_evidence` lists the evidence that shares the failure's request id.
- **Flake detection (3.1).** `test_run { runs, mode: first|all|detect_flake }` returns the pass rate and representative runs. Flaky passes make the report `partially_verified`.
- **Retry budget (3.2).** The 4th identical `test_run` within 60s is `blocked` with `retry_budget_exceeded`.
- **Dependency cache (3.3).** npm, pnpm, yarn, Go and pip caches are mounted into docker sandboxes.
- **`test_run_batch` (3.4).** Runs independent suites concurrently.
- **Seccomp profile (4.1).** `docker/sandbox/seccomp-hardened.json`, opt-in via `AI_SELF_TEST_SECCOMP_PROFILE`.
- **Audit log (4.4).** Every tool call on a sandbox is logged with a SHA-256 of its input.
- **Prometheus metrics (5.3).** `AI_SELF_TEST_METRICS_PORT` exposes tool calls, durations, policy denials and live sandboxes, processes and services.
- **MCP client config generator (5.4).** `ai-self-test install-config <claude|claude-code|cursor|windsurf|vscode> [--docker]`. It backs up the old config, is idempotent, and refuses to overwrite invalid JSON.
- **Framework result normalizers (6.1).** Parsers for JUnit XML (also covers pytest, node, maven), Vitest/Jest JSON, Playwright JSON, `go test -json` and TAP. `test_run.parser` returns per-case `cases`.
- **Contract v2 (6.2).**
  - The schema and runner moved into the server and are exposed as the `contract_run` tool.
  - New: `vars`, `${steps.<id>.<path>}` references, rich `expect` blocks, and step kinds `snapshot`, `file_assert`, `browser`, `log_search`, `wait`.
  - `test_levels` enforcement: a declared level with no step is reported `not_run`.
  - `stop_on_failure`.
- **Regression baseline store (6.3).** `baseline_save` and `report_diff` report regressions, fixes, additions and removals.
- **CLI.**
  - `run --out --junit --workspace --strict --quiet`, with a human summary on stderr and exit code `2` for an invalid contract.
  - `doctor` launches Chromium for real and detects container environments.
  - New commands: `mcp`, `mcp-config`.
- **Docker.**
  - `docker/mcp-server/Dockerfile`: an image of the MCP server with Node, Go, Chromium, the Docker CLI and compose.
  - `AI_SELF_TEST_HOST_PATH_MAP` for sibling containers.
  - `sandbox_create.ports`.
  - The sandbox image now ships Go and Python.
  - `docs/docker.md` covers the matrix of where the agent and the server run.
- **GitHub Action.** Uploads `report.json`, `junit.xml` and the sandbox artifacts; updates a single PR comment; new outputs `report` and `junit`.
- **CI.**
  - A static job (lint, format, typecheck, `pnpm audit`).
  - A Node 20/22 matrix with coverage thresholds.
  - An e2e job with real Chromium, Go and the docker runtime, where a missing prerequisite now fails instead of skipping.
  - An action self-test: the green path must pass and a deliberate regression must fail.
  - A build and stdio smoke test of the MCP server image.
- Tests: the suite grows from 53 to 127 passing, plus 6 docker-runtime tests that run in CI. It includes CLI tests, a real `curl` blocked by the proxy, a timeline/audit end-to-end test, and docker isolation tests (syscalls, read-only rootfs, published ports, `network: none`).
- `CONTRIBUTING.md`, `SECURITY.md`, issue and PR templates.

### Changed

- `server.ts` is a thin transport over `tool-registry.ts` (`buildTools` / `callTool`). The server destroys every sandbox on shutdown or when stdin closes.
- `tools/list` schemas now carry field descriptions, `integer` types and defaults.
- `report` returns `partially_verified` (not `passed`) when nothing ran or anything was flaky, and adds `summary.flaky`, `summary.llm_judgments` and a `cases` summary.
- `assert` MCP handler is async (`assertAny`) to support snapshots; the library `assertTool` stays synchronous.
- The sample `node-service` logs `request_id` per request.

## [0.2.1] — 2026-09-26

### Added

- **Docker runtime — real isolation.** `sandbox_create runtime: "docker"` now executes commands inside a per-sandbox container via `docker exec`, with `--read-only` root, tmpfs `/tmp` + `.sandbox`, `--cap-drop ALL`, `--security-opt no-new-privileges`, and pids/memory/cpu limits. Fails fast with a clear error when the daemon is down; `sandbox_destroy` force-removes the container. (apps/mcp-server/src/runtime/docker-runtime.ts)
- **`semantic_evaluate` tool** — LLM judgment over an OpenAI-compatible endpoint (`AI_SELF_TEST_LLM_*`). Result always tagged `llm_judgment`; never counts as a deterministic pass; returns `not_run` when unconfigured. (apps/mcp-server/src/tools/semantic-evaluate.ts)
- **`kafka_produce` / `kafka_consume` tools** — kafkajs-backed, broker allowlist enforced, consume is a bounded/finite read. Lazy-load kafkajs; `not_run` when the driver is absent. (apps/mcp-server/src/tools/kafka.ts)
- **Real browser e2e** — `tests/e2e/web-app-login.test.ts` drives the `examples/web-app` login → dashboard journey with actual Playwright (Chromium), plus a wrong-password rejection case.
- **Docker runtime e2e** — `tests/integration/docker-runtime.test.ts` asserts the availability guard and (when the daemon is up) that in-container `hostname` differs from the host.
- LICENSE (MIT).
- ESLint (flat config) + Prettier config, wired into `lint` / `format` scripts.
- `engines.node >= 20`, root `type: module`.

### Changed

- Bumped `vitest` 2.1.9 → 4.1.11 and added `vite` ^6.4.3 — closes 7 dependency advisories (1 critical, 1 high, 5 moderate). `pnpm audit` now reports **no known vulnerabilities**.
- Removed empty `packages/` and top-level `tests/` scaffolding; workspace globs and README layout updated to match reality.
- `command_run` dispatches to the Docker backend when the sandbox runtime is `docker`.

### Fixed

- ESLint surfaced and fixed: switch fall-through in the CLI, a useless regex escape in the assertion engine.

### Security

- All shipped dependency advisories resolved (see Changed). Remaining deferred hardening (egress proxy, seccomp profile) tracked in `docs/roadmap.md`.

## [0.2.0] — 2026-09-25

### Added — new MCP tools

- `test_discover` — enumerate test files per framework (vitest/jest/playwright/gotest/pytest/node); returns file list + copy-pasteable filter example. (apps/mcp-server/src/tools/test-discover.ts)
- `file_assert` — deterministic assertion over files: `exists`, `not_exists`, `equals`, `contains`, `matches`, `json_schema`. (apps/mcp-server/src/tools/file-assert.ts)
- `log_search` — regex/substring search across a managed service's logs (process, docker, compose). (apps/mcp-server/src/tools/log-search.ts)
- `db_query` — parameterized SQL against a SQLite file inside the sandbox. Refuses production-looking paths. Lazy-loads `better-sqlite3`; returns `not_run` with reason if the driver is not installed. (apps/mcp-server/src/tools/db-query.ts)
- `coverage_report` — parse istanbul JSON, Go `-coverprofile`, or lcov info into a normalized per-file summary. (apps/mcp-server/src/tools/coverage-report.ts)
- `browser_install` — install Playwright browser binaries into the sandbox on demand. (apps/mcp-server/src/tools/browser-install.ts)

### Added — security & evidence middleware

- Secret redactor for stdout/stderr and command output: AWS access keys, GitHub tokens (`ghp_`, `gho_`), Slack tokens (`xox[abp]-`), JWTs, PEM private-key blocks, generic `Bearer` tokens, `password=…` KV pairs. Custom patterns via `AI_SELF_TEST_REDACT_PATTERNS`. (apps/mcp-server/src/security/secret-redactor.ts)
- Audit log — every `command_run` invocation writes a JSONL entry (ts, sandbox_id, command, status, exit_code, duration_ms, redaction hits) to `<artifacts>/<sandbox_id>/audit.log`. (apps/mcp-server/src/execution/audit-log.ts)

### Added — samples

- `examples/go-service` — Go HTTP service with `internal/order` package + unit tests, exercised by a new e2e suite (`apps/mcp-server/tests/e2e/go-service.test.ts`; auto-skips when Go is not installed).
- `examples/web-app` — minimal HTML app with `/login` → `/dashboard` flow suitable for `browser_run` journeys.
- `examples/contracts/orders-api.yaml` — sample contract for the new CLI.

### Added — standalone CLI and CI

- `apps/cli` (`ai-self-test`) — CLI wrapper over the MCP tools: `run <contract.yaml>`, `detect [<workspace>]`, `doctor`, `version`. Emits a JSON `report` on stdout; exits 0 on `passed | partially_verified`, 1 on `failed`. (apps/cli/src/index.ts)
- `action.yml` at repo root — reusable composite GitHub Action that installs deps, builds the toolkit, executes a contract, and posts the report to `$GITHUB_STEP_SUMMARY`.
- `.github/workflows/ci.yml` — CI that builds and runs unit/integration/e2e suites on push and PR.

### Added — docs

- `docs/roadmap.md` — 30 planned extensions grouped by priority (P0–P6) with acceptance criteria.
- `CHANGELOG.md` — this file.
- README, `docs/mcp-tools.md`, `docs/skill.md` updated with the new tool surface.

### Changed

- `apps/mcp-server` now exposes a library entry point (`./dist/index.js`) via `exports`, consumed by the CLI. The MCP stdio server remains reachable as `@ai-self-test/mcp-server/server` and via the `ai-self-test-mcp` bin.
- `command_run` result stdout/stderr pass through the secret redactor before returning to the caller.

### Fixed

- Nothing in this release fixes a shipped bug; the toolkit was greenfield in 0.1.0.

### Deferred (still in roadmap)

- Docker runtime with real container isolation, container hardening, and egress proxy (roadmap 0.1, 4.1, 4.2).
- Kafka primitives (roadmap 1.2).
- `semantic_evaluate` (LLM judge — roadmap 2.1).
- Snapshot assertions, timeline recorder, trace correlation (roadmap 2.2–2.4).
- Flake detector, retry budget, dependency cache, parallel `test_run` (roadmap 3.x).
- Framework result normalizers, contract loader v2, regression baseline (roadmap 6.x).
- Prometheus metrics and MCP client config generator (roadmap 5.3, 5.4).

Each deferred item retains its acceptance criteria in `docs/roadmap.md`.

## [0.1.0] — 2026-09-25 (initial scaffold)

### Added

- MCP server with 14 tools: `project_detect`, `sandbox_create`, `sandbox_destroy`, `command_run`, `program_run`, `program_stop`, `test_run`, `service_start`, `service_stop`, `service_logs`, `http_request`, `browser_run`, `assert`, `report`.
- Sandbox runtime (process backend), command/filesystem/network policies, production-URL guard, resource limits.
- Playwright-backed `browser_run` (screenshot + trace on failure).
- Self-test skill: `SKILL.md`, 6 references, 1 YAML contract template.
- Sample `examples/node-service` exercised by integration + e2e suites.
- `docker/sandbox/Dockerfile` for future Docker runtime.
- 33/33 tests green (22 unit, 7 integration, 4 e2e).

### Added in a follow-up commit (still 0.1.x)

- Skill expanded to 20 references + 6 templates + 3 checklists + 6 playbooks + 8 declarative workflows.
- `docs/roadmap.md` catalog of planned extensions.
