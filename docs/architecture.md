# Architecture

```
AI Agent
  │
  ▼
Self-Test Skill      (skills/self-test/SKILL.md)
  │                   decides WHAT to test
  ▼
Self-Test MCP        (apps/mcp-server)          ◄── also: CLI (apps/cli), GitHub Action (action.yml)
  │                   executes HOW to test
  │   tool-registry: validate → dispatch → metrics / audit / timeline
  ▼
Sandbox Runtime      (runtime/*)  process | docker
  │
  ├── command executor / process manager / test runner (flake, retry budget, batch, parsers)
  ├── egress proxy (per sandbox, allowlist at connection level)
  ├── service manager (compose / docker / process)
  ├── HTTP client (undici, policy, x-request-id)
  ├── Playwright browser (policy-checked, proxied)
  └── artifacts + timeline + audit log
  │
  ▼
Test Evidence        (testing/*, tools/report.ts)
  │                   TestResult (+cases), Evidence, Artifact, timeline, related_evidence
  ▼
AI Agent             (interprets, iterates)
```

## Layers

- **skills/self-test**: Markdown for the agent. No code executes here. It teaches the model how to reason about tests, evidence and iteration.
- **apps/mcp-server**: the MCP server.
  - `src/tool-registry.ts` defines the 28 tools and `callTool`, the single dispatch path. It handles validation, metrics, the audit log and timeline events.
  - `src/server.ts` is the thin stdio transport. It destroys every sandbox on shutdown.
  - `src/index.ts` is the library entry point used by the CLI.
- **runtime/**:
  - the sandbox registry (spec, timeline, retry history, proxy handle);
  - `docker-runtime.ts`: a pure `buildRunArgs` (hardening, caches, ports, proxy env, host-path mapping for sibling containers), `docker exec`, and in-container program management via pidfiles.
- **execution/**:
  - command executor (policy, confinement, env scrub, proxy env, redaction, audit);
  - process manager (healthchecks, docker-aware);
  - test runner (runs/modes, retry budget, parsers, batch);
  - timeline, audit log, artifacts.
- **testing/**: deterministic assertion engine, snapshot store + unified diff, framework result parsers (JUnit, Vitest/Jest, Playwright, go test, TAP), result types. Pure functions, unit-tested.
- **security/**: command, filesystem, network, env policies; production guard; shell quoting; secret redactor; egress proxy.
- **testing/project-detect.ts**: framework detection used internally by `test_discover`.
- **observability/**: dependency-free Prometheus registry and `/metrics` server.
- **config/**: env-driven config (`AI_SELF_TEST_*`) and host-path mapping.

## Why a strategy pattern for runtime

Docker adds latency and setup that hurt the inner loop. Process runtime plus strong policy covers most real dev tasks: unit, integration, api, and e2e against localhost. The docker runtime is there for hostile code and CI parity. Callers pick per sandbox, and the tool surface is identical, including `program_run`, which runs inside the container on the docker runtime.

## Evidence, not opinion

The MCP server has no pass/fail path at all: it executes and returns evidence. Verdicts come from `@ai-self-test/evidence` (pure functions), used by the Skill's `scripts/evidence` and by the CLI. An agent may record its own judgment as evidence of kind `llm_judgment`; the report never counts it as a pass.

The contract runner lives in the CLI (`apps/cli/src/contract/`). `ai-self-test run` starts the MCP server as a child process and executes every step through MCP tool calls, so a contract gets exactly the server's policies. It imports nothing from the server except its config loader (`@ai-self-test/mcp-server/config`, for `doctor`).

## Running in containers

See [docker.md](docker.md). The server can run inside the agent's container, in its own image (`docker/mcp-server`), or next to a Docker-in-Docker sidecar.
