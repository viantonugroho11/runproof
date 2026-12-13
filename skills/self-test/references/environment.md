# Environment Variables & Runtime Knobs

## MCP server env vars

| Variable                     | Default              | Effect                                                                                            |
| ---------------------------- | -------------------- | ------------------------------------------------------------------------------------------------- |
| `RUNPROOF_RUNTIME`       | `process`            | `process` or `docker`. Chooses sandbox backend.                                                   |
| `RUNPROOF_TIMEOUT`       | `300`                | Default command timeout in seconds.                                                               |
| `RUNPROOF_ARTIFACTS_DIR` | `.sandbox/artifacts` | Where screenshots, traces, dumps land.                                                            |
| `RUNPROOF_NETWORK_MODE`  | `restricted`         | `none` \| `restricted` \| `open`. Governs `http_request`.                                         |
| `RUNPROOF_ALLOW_HOSTS`   | `""`                 | Comma-separated allowlist added to the default `localhost, 127.0.0.1, ::1, host.docker.internal`. |
| `RUNPROOF_ALLOW_PROD`    | unset                | Set to `1` to lift the production-URL guard. Do not do this.                                      |
| `RUNPROOF_METRICS_PORT`  | unset                | (planned) Prometheus metrics port.                                                                |

## Sandbox-level overrides

Pass per-call in `sandbox_create`:

```json
{
  "workspace": "/abs/path",
  "runtime": "docker",
  "network": "restricted",
  "allowHosts": ["registry.mycorp.local"],
  "timeoutSeconds": 600
}
```

## Passing env vars into tests

`command_run`, `program_run`, `test_run`, `service_start` all accept an `env` object. Values from the MCP server's own environment are inherited unless overridden.

Do NOT export these into the MCP server's process:

- `AWS_*`, `GCP_*`, `AZURE_*` credentials.
- `GITHUB_TOKEN` with more than repo:read scope.
- Anything from your `~/.aws/credentials` or `~/.kube/config`.

If a test needs a credential, use a test credential and pass it via `env`, so it is per-invocation and never persists.

## When to escalate to the human

Ask the user before:

- Setting `RUNPROOF_ALLOW_PROD=1`.
- Adding a real domain to `RUNPROOF_ALLOW_HOSTS`.
- Running any credential-bearing command.
- Increasing `RUNPROOF_TIMEOUT` past 15 minutes.

See [human-escalation.md](human-escalation.md) for the full list of bright lines.
