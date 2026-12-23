# Security Model

Running arbitrary code on behalf of an AI agent is dangerous. This document covers the risks, what the toolkit defends against, and what it does NOT defend against.

## Threat model

- An LLM produces a command that would delete the developer's files, exfiltrate credentials, or reach production.
- An LLM produces a test that mutates a real production database.
- An LLM produces a network request to a production endpoint by mistake.
- A test process reads host secrets from env vars and prints them into the agent's context.
- Code under test (or a malicious dependency) phones home.

We assume the operator (the developer running the MCP server) is not hostile.
We assume the code and tests the LLM generates MAY be hostile, through misunderstanding or prompt injection.

## Layered defenses

### Command policy (`security/command-policy.ts`)

A regex deny list at the entry point of `command_run`, `program_run` and `service_start`. It blocks:

- recursive `rm` in any flag spelling on the home directory or an absolute path outside `/tmp`
- `mkfs`, `dd of=/dev/…`, fork bombs
- `shutdown`, `reboot`, `halt`, `poweroff`
- `curl … | sh`, `wget … | sh`
- `sudo`, `su -`
- references to `.ssh`, `.aws/credentials`, `.env` files, and kube/gcloud configs, however the home directory is written. Templates and test values (`.env.example`, `.env.test`, …) are allowed.

A refused command never starts and is reported as `blocked`.

Pattern matching alone is not enough: a determined program can still build these commands at run time. This is the outermost layer, not the only one.

### Workspace confinement (`security/filesystem-policy.ts`)

`resolveInWorkspace` is segment-aware, so `/ws/app-evil` is not inside `/ws/app`. It is used by:

- `db_query`, `coverage_report`; the CLI's contract `file_assert` step applies the same check
- the `cwd` of `command_run` / `program_run` / `test_run`
- `report_file` for parsers
- snapshot names and baseline keys

Absolute paths, `..` and symlinks that lead outside are refused. `report_file` is checked again after the command ran, because the command can create the link. `db_query` also refuses `ATTACH` and `VACUUM INTO`, which open other files. The docker runtime additionally only mounts the workspace.

### Environment scrubbing (`security/env-policy.ts`)

Sandboxed commands inherit the host environment minus variables whose names look like credentials (`TOKEN`, `SECRET`, `PASSWORD`, `CREDENTIAL`, `PRIVATE_KEY`, `API_KEY`, `ACCESS_KEY`, `AUTH`, …). So `env` inside a test never prints the operator's `GITHUB_TOKEN`.

- `RUNPROOF_ENV_PASSTHROUGH=NPM_TOKEN,…` keeps specific names.
- Variables passed explicitly via a tool's `env` input are always delivered.
- On the docker runtime, env values reach `docker exec` through the CLI's environment, not argv, so they do not appear in `ps`.

### Network policy + egress proxy (`security/network-policy.ts`, `security/egress-proxy.ts`)

Modes:

- `none`: no network (docker: `--network none`).
- `restricted` (default): loopback, `host.docker.internal`, and `allowHosts` only. Entries can be exact, `*.example.com`, or presets (`@package-registries`, `@github`, `@playwright`).
- `open`: opt-in for trusted environments only.

Where the allowlist is checked:

- in `http_request`, on every redirect hop (credentials are dropped when a redirect changes origin);
- in `healthcheck` URLs; loopback is always allowed, and redirects are not followed;
- in `browser_run` (every `goto`/`base_url`), and the Kafka brokers;
- **at connection level** by a per-sandbox forward proxy. Every command, program and browser in a restricted sandbox gets `HTTP(S)_PROXY` pointing at it. The proxy answers `CONNECT` and absolute-URI requests to non-allowlisted hosts with `403`, without resolving them. Denials go to the timeline, the audit log and `runproof_policy_denials_total{kind="egress"}`.

**Limits:** with the process runtime the proxy is cooperative. A program that ignores proxy env vars and opens raw sockets is not stopped. For hostile code, use the docker runtime with `network: "none"`.

When the proxy has to be reachable from docker sandboxes on Linux:

- Bind it to the docker0 gateway (`RUNPROOF_PROXY_BIND=172.17.0.1`), not `0.0.0.0`.
- Even though it only forwards to allowlisted hosts, do not expose it on the LAN.

### Production guard

Any URL or host matching `prod`, `production` or `prd` is refused by `http_request`, `browser_run` and the egress proxy. SQLite paths containing `prod` (but not `product`) are refused by `db_query`. Only `RUNPROOF_ALLOW_PROD=1` overrides this, and that should be reserved for an intentional, human-authorized workflow.

### Shell quoting (`security/shell-quote.ts`)

Values that tools interpolate into shell commands are single-quoted, so an env value like `$(rm -rf ~)` stays literal. This covers:

- container names, images, ports, env and compose files in `service_start`
- the service names used by `service_logs` / `log_search`

### Resource limits (`runtime/resource-limits.ts`)

Every command runs under a timeout, which kills its whole process group, also inside the container. The docker runtime enforces `--memory`, `--cpus` and `--pids-limit`. The process runtime enforces timeouts.

### Retry budget

At most 3 identical `test_run` calls per 60s by default. After that the call returns `blocked` with `retry_budget_exceeded`. This stops an agent from rerunning until a flaky test happens to pass. Deliberate reruns use `runs` + `mode: detect_flake`, which reports the pass rate honestly.

### Docker runtime hardening (`runtime/docker-runtime.ts`)

- `--read-only` rootfs, tmpfs `/tmp`, `HOME=/tmp`
- `--cap-drop ALL`, `--security-opt no-new-privileges`
- limits from the sandbox spec; runs as the invoking uid:gid on Linux
- ports published on loopback only
- optional seccomp profile `docker/sandbox/seccomp-hardened.json`, which denies mount, namespaces, kernel modules, ptrace, bpf, keyring and mknod. It replaces Docker's default profile, so review it for your threat model.

Mounting `/var/run/docker.sock` into a container, which the "MCP in Docker + docker runtime" setup requires, is root-equivalent on the host. See [docker.md](docker.md).

### Secret redaction + audit log

- `command_run` output and process-service logs are scrubbed for:
  - AWS keys, GitHub/Slack tokens, JWTs, PEM private keys
  - `Bearer` tokens and `password=` pairs
  - custom patterns from `RUNPROOF_REDACT_PATTERNS`
- Every tool call on a sandbox is logged to `audit.log` as JSONL, with a SHA-256 of the input rather than the input itself.
- Policy denials are logged with their reason.

## What we do NOT defend against

- A malicious operator running the server against their own laptop.
- A kernel-level exploit inside the sandbox, or container escapes beyond what the docker hardening flags prevent.
- A pre-existing rootkit on the host.
- A program in a _process_ sandbox that bypasses proxy env vars with raw sockets (use docker + `network: none`).
- Secrets printed in formats the redactor does not recognize.
- An LLM using a legitimate command in a legitimate way with malicious intent. There is no oracle for that.

## Operational advice

- Run in a fresh directory, not your home directory.
- Do not export cloud credentials into the MCP server's environment. Scrubbing is a safety net, not a vault.
- Use the docker runtime with `network: "none"` for untrusted code paths.
- Review `<workspace>/.sandbox/artifacts/<sandbox>/audit.log` and `timeline.jsonl` before publishing artifacts.
- Report vulnerabilities privately; see [SECURITY.md](../SECURITY.md).
