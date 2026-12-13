# RFC: Thin MCP server — executor only

Status: Draft · Target: v0.5.0 (deprecate) → v1.0.0 (remove)

## Problem

The README says the MCP server "never decides correctness", but today it does:
it extracts acceptance criteria, ranks tickets, scopes tests from a diff,
evaluates assertions, diffs baselines, composes the final report, and runs
whole contracts end to end. The Skill ships only Markdown/YAML, no scripts.
Reasoning and evidence logic therefore sit in the wrong layer, and 31 tools
inflate every agent's context.

## Target split

| Layer                                               | Owns                                                                                                                                                                             | Never does                                                     |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| **MCP server** (`apps/mcp-server`)                  | Sandbox lifecycle, running processes/services/tests/HTTP/browser/DB/Kafka, policy enforcement (command, network, filesystem, secrets, egress), recording raw evidence + timeline | Decide pass/fail, interpret tickets, pick scope, build reports |
| **Evidence library** (`packages/evidence`, new)     | Pure deterministic logic: assertions, AC extraction/matrix, ticket key ranking, scope matching, baseline diff, report composition                                                | Any process, network or sandbox I/O                            |
| **Skill scripts** (`skills/self-test/scripts`, new) | Thin CLIs over `packages/evidence`: read evidence JSON on stdin/file, write result JSON                                                                                          | Execute the code under test                                    |
| **SKILL.md**                                        | Workflow and reasoning: what to run, how to read failures                                                                                                                        | —                                                              |

Rule of thumb: **if it needs the sandbox or the outside world, it is MCP; if it
only transforms evidence, it is a script.** Security policy checks stay in MCP
because they are enforcement, not judgment.

## Tool classification (from audit)

### Keep in MCP (executor) — 20

`sandbox_create`, `sandbox_destroy`, `command_run`, `program_run`,
`program_stop`, `service_start`, `service_stop`, `service_logs`, `test_run`,
`test_run_batch`, `http_request`, `browser_run`, `browser_install`,
`db_query`, `kafka_produce`, `kafka_consume`, `timeline_get`, `log_search`,
`coverage_report`, `test_discover`

Adjustments:

- `test_run` / `test_run_batch`: keep output-format parsing (JUnit, Vitest,
  `go test -json`, TAP) as normalization; move flake classification and retry
  verdicts to `packages/evidence`. Return raw + normalized cases.
- `service_logs`, `log_search`, `coverage_report`, `test_discover`: return
  raw data; drop derived judgments.

### Move to scripts, deprecate MCP tool — 9

| Tool                 | Logic moves to                           | Script                                                                    | MCP wrapper in v0.5  |
| -------------------- | ---------------------------------------- | ------------------------------------------------------------------------- | -------------------- |
| `assert`             | `testing/assertions`, `testing/snapshot` | `scripts/assert`                                                          | delegates to library |
| `file_assert`        | `testing/assertions`                     | `scripts/assert --file` (reads via `command_run cat` or provided content) | delegates            |
| `report`             | `testing/ac-matrix`, report builder      | `scripts/report`                                                          | delegates            |
| `report_diff`        | `diffReports`                            | `scripts/baseline diff`                                                   | delegates            |
| `baseline_save`      | `ticketKey`, history layout              | `scripts/baseline save` (git HEAD via caller)                             | delegates            |
| `ac_extract`         | `extractAc`                              | `scripts/extract-ac`                                                      | delegates            |
| `ticket_detect`      | `extractKeys`, `rankTickets`             | `scripts/detect-ticket` (git data via `command_run`)                      | delegates            |
| `scope_from_changes` | `featureOf`, `matchTests`                | `scripts/scope` (diff via `command_run git diff`)                         | delegates            |
| `project_detect`     | classifier                               | `scripts/detect-project`                                                  | delegates            |

### Special cases

- **`semantic_evaluate`**: an LLM verdict inside the server contradicts the
  principle outright. The agent is already an LLM; judgment belongs to it,
  guided by SKILL.md. Deprecate with no replacement script; document the
  pattern in `references/evidence.md` (tag such conclusions `llm_judgment`).
- **`contract_run`** (`contract/runner.ts`, 492 lines): orchestration +
  verdicts. Split: steps become a sequence of executor calls driven by the
  Skill (`workflows/*.yaml`); verdicts via `scripts/report`. The CLI keeps
  `self-test run <contract>` by composing executor + library in-process.
  Deprecate the MCP tool.

Result: **31 → 20 MCP tools** after v1.0.

## Deprecation mechanics (v0.5.0)

1. Each deprecated tool keeps its name and schema, but its handler calls
   `packages/evidence`, so behaviour stays the same.
2. The tool description is prefixed `[DEPRECATED — removed in v1.0; use
skills/self-test/scripts/<x>]`, and the result carries
   `"deprecated": { "since": "0.5.0", "replacement": "scripts/<x>" }`.
3. Env var `AI_SELF_TEST_LEGACY_TOOLS` (default `1` in 0.5, `0` in 0.9, gone in
   1.0); `0` hides deprecated tools from `tools/list` and refuses calls to them.
4. CHANGELOG `Deprecated` section lists all 11 tools.

## Migration steps (one PR each)

1. **Extract library.** ✅ Done (#34). Create `packages/evidence`. Move pure modules:
   `testing/assertions`, `ac-matrix`, `parsers`, `diff`, `test-result`, and the
   buried functions `extractAc`, `extractKeys`/`rankTickets`,
   `featureOf`/`matchTests`, `diffReports`/`ticketKey`. Fix the blocker:
   `contract/schema.ts` imports `BrowserStepSchema` from `tools/browser-run.ts`
   — move schemas to a `schemas/` module. Tools re-import; no behaviour change.
2. **Scripts.** ✅ Done (#36): `ai-self-test evidence <cmd>` + `skills/self-test/scripts/evidence`; `report` composition moved to `packages/evidence` (`buildReport`). Originally: add `skills/self-test/scripts/*` (Node, JSON in/out, `--help`),
   built from `packages/evidence`. Unit tests reuse existing ones
   (`ac-extract`, `ac-matrix`, `report`, `scope-from-changes`, `ticket-detect`,
   `baseline-ticket`).
3. **Deprecate.** ✅ Done: the 11 tools are marked (description prefix + `deprecated` result metadata), and the flag is the env var `AI_SELF_TEST_LEGACY_TOOLS` (default `1`). `assert` is deprecated for value kinds only: `snapshot_*` kinds read and write the sandbox workspace, so they are executor work and stay.
4. **SKILL.md + workflows.** ✅ Done: SKILL.md, workflows (new `script:` step), playbooks, references and checklists use executor tools → `scripts/evidence` → report. No deprecated tool is referenced except in the deprecation notes.
   Update `references/tool-cookbook.md`, `evidence.md`, `reporting.md`.
5. **CLI.** ✅ Done: the contract runner moved to `apps/cli/src/contract/` and
   executes every step as an MCP tool call on a child server process
   (`executor.ts`); verdicts come from `packages/evidence`. The only server
   import left is the public config loader (`@ai-self-test/mcp-server/config`).
6. **Remove.** ✅ Done ahead of 1.0, at the maintainer's request: the ten
   tools and the `AI_SELF_TEST_LEGACY_TOOLS` flag are gone; `assert` keeps the
   snapshot kinds. The server has 21 executor tools.

## Test gaps to close on the way

No direct tests for `db_query`, `kafka_produce`, `kafka_consume`,
`semantic_evaluate`, `browser_install`, `timeline_get`. Add executor
tests for the kept ones in step 1.

## Open questions

- ~~Script runtime~~ — decided in step 2: one CLI subcommand,
  `ai-self-test evidence <cmd>`, with `skills/self-test/scripts/evidence` as the
  shim. Table rows above that say `scripts/<x>` mean `scripts/evidence <x>`.
- Does `project_detect` stay as a cheap executor read (it is fs-only)?
  Proposal: move, since classification is logic and the agent can read files.
