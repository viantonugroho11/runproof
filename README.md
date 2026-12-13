<div align="center">

# ai-self-test

**Execution-backed verification for AI coding agents.**

The agent does not just claim its change works. It proves it: it runs the code, the tests, the services and the browser inside a policy-enforced sandbox, and reports only what the evidence supports.

[![CI](https://github.com/viantonugroho11/tools-qa/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/viantonugroho11/tools-qa/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/viantonugroho11/tools-qa?sort=semver)](https://github.com/viantonugroho11/tools-qa/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Node](https://img.shields.io/badge/node-%3E%3D20-339933?logo=node.js&logoColor=white)
![MCP](https://img.shields.io/badge/MCP-stdio-6E56CF)

[Quick start](#quick-start) ·
[How it works](#how-it-works) ·
[Tools](#mcp-tools) ·
[Contracts](#contracts) ·
[CI](#github-action) ·
[Security](#security-model) ·
[Docs](#documentation)

</div>

---

## Why

Coding agents are good at writing code and at _saying_ it works. The gap between those two is where regressions ship. ai-self-test closes it in three ways:

- **Evidence over assertion.** A check counts as passed only when a tool actually executed it and returned a passing result. Anything else is reported as `not_run`, `blocked`, `unknown` or flaky, never rounded up to a pass.
- **Separation of concerns.** A Markdown **Skill** tells the agent _what_ to verify and _how to reason_ about failures. An **MCP server** executes and returns structured evidence. The server never decides correctness.
- **Safe by default.** Generated code and tests are treated as untrusted:
  - workspace confinement, command policy and credential scrubbing;
  - an allowlist-enforcing egress proxy and a production-URL guard;
  - an optional hardened Docker runtime.

## Features

|                                  |                                                                                                                                                                                                            |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **21 MCP tools, execution only** | Sandboxes, processes, services, tests, HTTP, browser (Playwright), SQLite, Kafka, snapshots, coverage, logs and timelines. The server runs things and returns evidence; it never judges.                   |
| **Evidence scripts**             | `scripts/evidence` (the Skill) and `ai-self-test evidence` turn evidence into verdicts: assertions, the report, the AC matrix, regressions, ticket detection and scope. Deterministic and offline.         |
| **Ticket-first verification**    | Detect the ticket, extract acceptance criteria, scope the run from the diff, and get an **acceptance-criteria matrix** in the final report.                                                                |
| **Honest reporting**             | Per-case results (JUnit, Vitest/Jest, Playwright, `go test -json`, TAP), flake detection, a retry budget, declared-but-unrun levels, and failures linked to the log lines that share their `x-request-id`. |
| **Two runtimes**                 | `process` for a fast inner loop. `docker` for isolation: read-only rootfs, no capabilities, resource limits, optional seccomp profile.                                                                     |
| **Runs anywhere**                | Stdio MCP server, CLI, composite GitHub Action, and a Docker image for agents that themselves run in containers.                                                                                           |
| **Agent-agnostic**               | One-command setup for Claude Code, Claude Desktop, Cursor, Windsurf, VS Code and Codex.                                                                                                                    |

## How it works

```mermaid
flowchart LR
    A[AI agent] -->|reads| S[Skill<br/><i>what to verify</i>]
    A -->|calls| M[MCP server<br/><i>executes</i>]
    M --> X[Sandbox<br/>process · docker]
    X --> E[Evidence<br/>results · logs · timeline · artifacts]
    E --> P[scripts/evidence<br/><i>interprets</i>]
    P --> R[Report<br/>status · AC matrix · regressions]
    R --> A
```

A typical run looks like this:

1. **Understand.** Read the manifests and run `test_discover`. For a ticket: `scripts/evidence detect-ticket` and `extract-ac`.
2. **Scope.** `git diff` (via `command_run`) and `test_discover` into `scripts/evidence scope`.
3. **Execute.** Inside a sandbox, the agent runs:
   - `test_run` / `test_run_batch` for the test suites;
   - `program_run` and `service_start` for the app and its dependencies;
   - `http_request`, judged with `scripts/evidence assert`;
   - `browser_run` for UI journeys.
4. **Investigate.** `log_search` by request id, `timeline_get`, `coverage_report`. The agent fixes the root cause, not the symptom.
5. **Report.** `scripts/evidence report` returns the final status, per-case results, the AC matrix and related evidence. `scripts/evidence report-diff` compares the run with a saved one.

## Quick start

**Requirements:**

- Required: Node.js ≥ 20 and pnpm 9 (via `corepack enable`).
- Optional: Docker for the docker runtime, Chromium for browser checks, Go for Go projects.

```bash
git clone https://github.com/viantonugroho11/tools-qa.git ai-self-test
cd ai-self-test
corepack enable && pnpm install && pnpm build
```

Connect it to your agent. Each command writes the client config (backing up the old one) and installs the skill where the agent discovers it:

```bash
node apps/cli/dist/index.js install-config cursor    # claude-code | claude | cursor | windsurf | vscode
node apps/cli/dist/index.js install-skill  cursor    # cursor | claude | codex | agents
node apps/cli/dist/index.js doctor                   # verifies node, docker, sandbox image, chromium, go
```

Restart the client and the `ai-self-test` server appears with its tools. In the agent, ask it to _"self-test this change"_ or invoke `/self-test`.

<details>
<summary>Manual MCP configuration</summary>

```json
{
  "mcpServers": {
    "ai-self-test": {
      "command": "/absolute/path/to/node",
      "args": ["/absolute/path/to/ai-self-test/apps/mcp-server/dist/server.js"]
    }
  }
}
```

Use an absolute path to `node`. GUI clients such as Cursor and Claude Desktop do not load your shell `PATH`, so nvm/asdf/volta installs are otherwise not found.

</details>

<details>
<summary>Optional components</summary>

```bash
(cd apps/mcp-server && npx playwright install chromium)   # browser_run
docker build -t aist-sandbox:latest docker/sandbox           # runtime: "docker"
```

</details>

## Contracts

A contract is a versioned YAML file listing what to run and what must hold. `ai-self-test run` executes it from a terminal or CI: the CLI drives the MCP server over stdio and judges the results with the evidence library. An agent walks the same steps with the MCP tools.

```yaml
version: 3
name: ORD-12 amount validation
workspace: ../node-service

ticket: { key: ORD-12, summary: Reject orders with a non-positive amount }
ac:
  - id: AC-1
    criterion: Given an amount <= 0, when the order is validated, then it is rejected
  - id: AC-2
    criterion: The rejection message is understandable to the customer
    manual: { reason: copy needs product sign-off }

steps:
  - kind: test
    type: unit
    command: node --test --test-reporter=tap tests/*.test.js
    parser: tap
    covers:
      - { ac: AC-1, case: amount validation logic }
```

```bash
node apps/cli/dist/index.js run examples/contracts/ticket-v3.yaml --junit junit.xml --out report.json
```

The CLI writes the JSON report to stdout and a human summary to stderr. Exit codes:

| Code | Meaning                                                              |
| ---- | -------------------------------------------------------------------- |
| `0`  | `passed` or `partially_verified` (add `--strict` to fail on partial) |
| `1`  | `failed`                                                             |
| `2`  | invalid contract                                                     |

What each contract version adds:

- **v2:** `vars` (overridable with `--var key=value`), step references (`${steps.create.body.order.id}`), rich `expect` blocks, snapshots, and browser/log steps.
- **v3:** tickets, sources, acceptance criteria and per-step `covers`.

Examples: [`examples/contracts`](examples/contracts).

## GitHub Action

```yaml
name: self-test
on: pull_request

permissions:
  contents: read
  pull-requests: write

jobs:
  self-test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: viantonugroho11/tools-qa@v0.4.0
        with:
          contract: self-test.yaml
          comment-on-pr: "true"
          # install-browsers: "true"     # for browser steps
          # fail-on-partial: "true"      # treat partially_verified as failure
```

What the Action does:

- Writes the summary to the job summary.
- Keeps a single, updated PR comment.
- Uploads `report.json`, `junit.xml` and the sandbox artifacts (screenshots, traces, `audit.log`, `timeline.jsonl`).
- Exposes `status`, `report` and `junit` outputs.

The toolkit builds from the Action's own checkout. Inputs are passed through the environment and are never interpolated into shell.

## MCP tools

| Area                     | Tools                                                                                               |
| ------------------------ | --------------------------------------------------------------------------------------------------- |
| Discovery                | `test_discover`                                                                                     |
| Sandbox                  | `sandbox_create` · `sandbox_destroy` · `command_run`                                                |
| Processes & dependencies | `program_run` · `program_stop` · `service_start` · `service_stop` · `service_logs`                  |
| Tests                    | `test_run` · `test_run_batch` · `coverage_report`                                                   |
| Probes                   | `http_request` · `browser_run` · `browser_install` · `db_query` · `kafka_produce` · `kafka_consume` |
| Snapshots                | `assert` (`snapshot_matches` / `snapshot_update`)                                                   |
| Evidence                 | `log_search` · `timeline_get`                                                                       |

Judging the evidence is not a tool: see [`skills/self-test/scripts/README.md`](skills/self-test/scripts/README.md).

Every tool has a Zod-validated input schema, and its field descriptions are exposed through `tools/list`. Full reference: [`docs/mcp-tools.md`](docs/mcp-tools.md).

Status vocabulary, preserved end to end:

| Status    | Meaning                                                           |
| --------- | ----------------------------------------------------------------- |
| `passed`  | Executed and passed.                                              |
| `failed`  | Executed and failed.                                              |
| `not_run` | Should have run, but did not (missing tool, dependency, or step). |
| `blocked` | Refused by policy, timed out, or stopped by the retry budget.     |
| `unknown` | Ambiguous evidence.                                               |

## Security model

| Layer                         | What it enforces                                                                                                         |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Command policy                | Denies destructive or escalating commands (`rm -rf /`, `sudo`, `curl … \| sh`, secret paths).                            |
| Workspace confinement         | File tools, `cwd`, snapshots and baselines cannot leave the sandbox workspace.                                           |
| Environment scrubbing         | Credential-like host variables (`*TOKEN*`, `*SECRET*`, `*PASSWORD*`, …) are not inherited.                               |
| Network policy + egress proxy | `restricted` by default. The allowlist is enforced for `http_request`, `browser_run`, and everything the sandbox spawns. |
| Production guard              | Hosts matching `prod`, `production` or `prd` are refused unless explicitly allowed.                                      |
| Evidence hygiene              | Secret redaction on outputs; every tool call is audited with a hashed input.                                             |
| Docker runtime                | Read-only rootfs, `--cap-drop ALL`, `no-new-privileges`, resource limits, optional seccomp.                              |

The process runtime is not a VM. For untrusted code, use `runtime: "docker"` with `network: "none"`. See the full threat model in [`docs/security.md`](docs/security.md), and report vulnerabilities privately via [`SECURITY.md`](SECURITY.md).

## Configuration

All settings are optional environment variables. The most common:

| Variable                       | Default      | Purpose                                                                                |
| ------------------------------ | ------------ | -------------------------------------------------------------------------------------- |
| `AI_SELF_TEST_RUNTIME`         | `process`    | Default sandbox runtime (`process` \| `docker`).                                       |
| `AI_SELF_TEST_NETWORK_MODE`    | `restricted` | `none` \| `restricted` \| `open`.                                                      |
| `AI_SELF_TEST_ALLOW_HOSTS`     | —            | Allowlist: hosts, `*.domain`, presets `@package-registries`, `@github`, `@playwright`. |
| `AI_SELF_TEST_TIMEOUT`         | `300`        | Default command timeout, in seconds.                                                   |
| `AI_SELF_TEST_ENV_PASSTHROUGH` | —            | Credential-like variables to keep anyway.                                              |
| `AI_SELF_TEST_METRICS_PORT`    | —            | Expose Prometheus metrics on `127.0.0.1:<port>/metrics`.                               |

The complete list is in [`docs/mcp-tools.md`](docs/mcp-tools.md#config-env-vars).

## Running in Docker

The agent, the MCP server, or both can run in containers. The skill is plain Markdown and the server is a stdio process.

```bash
docker build -f docker/mcp-server/Dockerfile -t ai-self-test-mcp:latest .
node apps/cli/dist/index.js install-config cursor --docker
```

See [`docs/docker.md`](docs/docker.md) for sibling containers, host path mapping, and Docker-in-Docker.

## Documentation

| Document                                     | Contents                                              |
| -------------------------------------------- | ----------------------------------------------------- |
| [Architecture](docs/architecture.md)         | Layers, tool registry, runtimes, evidence model       |
| [MCP tools](docs/mcp-tools.md)               | Every tool, contract format, env vars, metrics        |
| [Skill](docs/skill.md)                       | Installing and using the self-test skill              |
| [Security](docs/security.md)                 | Threat model and enforced defenses                    |
| [Docker](docs/docker.md)                     | Running the agent or server in containers             |
| [Ticket-first RFC](docs/rfc-ticket-first.md) | Design of ticket and acceptance-criteria verification |
| [Roadmap](docs/roadmap.md)                   | Design record and acceptance criteria                 |
| [Changelog](CHANGELOG.md)                    | Release history                                       |

## Development

```bash
pnpm lint && pnpm format:check && pnpm typecheck
pnpm test               # unit (server + CLI)
pnpm test:integration   # real sandboxes, egress proxy, contracts
pnpm test:e2e           # sample services, Playwright, Go
```

```
apps/mcp-server/   MCP server, library entry point, and tests
apps/cli/          ai-self-test CLI (run, doctor, install-config, install-skill, mcp)
skills/self-test/  the Skill: SKILL.md, references, playbooks, templates, workflows
examples/          sample services (Node, Go, web) and contracts
docker/            sandbox image, seccomp profile, MCP server image
docs/              design and reference documentation
action.yml         composite GitHub Action
```

CI checks every pull request with:

- static analysis;
- unit and integration tests on Node 20 and 22, with coverage thresholds;
- end-to-end tests with Chromium, Go and the Docker runtime;
- a self-test of the Action: a correct contract must pass and a deliberate regression must fail;
- a build of the MCP server image.

Contributions are welcome. See [`CONTRIBUTING.md`](CONTRIBUTING.md).

## License

[MIT](LICENSE)
