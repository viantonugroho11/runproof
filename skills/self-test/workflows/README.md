# Workflows

Executable orchestration scripts an agent (or the planned standalone CLI, see `docs/roadmap.md` §5.1) can consume. Each workflow file is a YAML plan that expands into an ordered series of steps with named outputs the next step can reference. A step either executes something (`tool:`, an MCP tool) or interprets evidence (`script:`, a [`scripts/`](../scripts/README.md) command that runs locally and never touches the sandbox).

## Format

```yaml
name: <workflow-slug>
description: <one line>
inputs:
  <name>:
    type: string | number | boolean
    default: <optional>
    description: <one line>
steps:
  - id: <step-id>
    tool: <MCP tool name>            # execute: one of tool / script
    script: evidence <command>       # interpret: args are sent as JSON on stdin
    args:
      <arg>: <literal-or-${ref}>
    depends_on: [<step-id>, ...]     # optional
    on_error: continue | fail        # default: fail
    capture:
      <var>: <json_path from result>
final_report:
  results: ${*.test_result}
  evidence: ${*.evidence}
```

References use `${step_id.captured_var}`. `${*.x}` collects `x` from every step that captured it.

The MCP server doesn't execute workflows: the agent reads a workflow and walks it step by step. It issues each `tool:` step as an MCP call and runs each `script:` step in its own shell, e.g. `scripts/evidence report` with the step's `args` as stdin. A `script:` step whose command exits `1` has a failed verdict, which is a result, not an error. The planned CLI will execute them autonomously.

## Files

- `full-verification.yaml` — the whole ladder: detect → sandbox → services → app → unit → integration → api → e2e → report.
- `api-only.yaml` — for API changes: unit + integration + api, no browser.
- `bugfix.yaml` — reproduce → fix → verify + regression.
- `refactor.yaml` — characterization → refactor → same-outputs check.
- `upgrade-dep.yaml` — baseline → bump → typecheck → tests → smoke.
- `security-pass.yaml` — auth + authz + injection + secrets + CVE scan.
- `flake-hunt.yaml` — deterministic repro of an intermittent failure.
- `ci-mirror.yaml` — replay the exact steps the repo's CI runs.
- `chaos.yaml` — stop a dependency, assert graceful degradation, restart it, assert recovery.
