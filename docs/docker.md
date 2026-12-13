# Running with Docker

Short answer: **yes**. The MCP server and the skill both work when the AI agent itself runs inside Docker. The skill is plain Markdown the agent reads, and the MCP server is a stdio Node process. Neither one cares where it runs. The only parts that need extra setup are the ones that talk to a Docker daemon: the `docker` sandbox runtime and `service_start kind=docker|compose`.

| Where the agent runs | Where the MCP server runs | `runtime: process` | `runtime: docker` | Browser (`browser_run`) |
| --- | --- | --- | --- | --- |
| Host | Host (`node dist/server.js`) | ✅ | ✅ needs the Docker daemon + `runproof-sandbox` image | ✅ `npx playwright install chromium` |
| Host | Container (`runproof-mcp` image) | ✅ inside the MCP container | ✅ mount `docker.sock` + mount the workspace at the same path | ✅ bundled in the image |
| Container (devcontainer, CI job, agent sandbox) | Same container (stdio child) | ✅ | ⚠️ mount `docker.sock` + same-path workspace or `RUNPROOF_HOST_PATH_MAP` | ✅ `npx playwright install --with-deps chromium` |
| Container | Container (Docker-in-Docker sidecar) | ✅ | ✅ `DOCKER_HOST=tcp://dind:2375` | ✅ |

Two ways to drive a browser, and where each one runs:

- **`browser_run`** runs Playwright inside the MCP server process, so the browser lives wherever the server lives: on the host for a host server, inside the image for the `runproof-mcp` container. Its URLs are checked against the sandbox allowlist, and sub-resources go through the egress proxy.
- **The project's own Playwright suite** (`test_run` with `parser: "playwright"`) runs as a sandbox command. On `runtime: process` that is the host (or the agent's container), which needs `npx playwright install --with-deps chromium` there. On `runtime: docker` it runs inside the sandbox container, which must have the browsers. Its traffic only goes through the egress proxy if the test honours `HTTP(S)_PROXY`.

In both cases the app under test must be reachable from where the browser runs. Start it with `program_run` in the same sandbox, or list its host in `allowHosts`. See the skill's `references/e2e-testing.md` for how to choose.

For most agent-in-a-container setups, use `runtime: process`. The container already isolates the agent, and the process runtime still enforces the command policy, filesystem confinement, env scrubbing, the egress proxy and timeouts.

---

## 1. Agent inside a container, MCP server in the same container

This covers Claude Code / Cursor / Codex running in a devcontainer, a CI job container, or any agent sandbox.

```dockerfile
FROM node:22-bookworm
RUN corepack enable
# toolkit
COPY . /opt/runproof
RUN cd /opt/runproof && pnpm install --frozen-lockfile && pnpm build \
 && cd apps/mcp-server && npx playwright install --with-deps chromium
# skill (Claude Code layout; adapt for your agent)
RUN mkdir -p /root/.claude/skills && cp -r /opt/runproof/skills/self-test /root/.claude/skills/self-test
```

The agent's MCP config (inside the container):

```json
{ "mcpServers": { "runproof": { "command": "node", "args": ["/opt/runproof/apps/mcp-server/dist/server.js"] } } }
```

Or generate it:

```bash
node /opt/runproof/apps/cli/dist/index.js install-config claude-code
```

Check that it works:

```bash
node /opt/runproof/apps/cli/dist/index.js doctor
```

`doctor` detects that it runs in a container and tells you whether `runtime: docker` is usable.

### Using `runtime: docker` from inside a container

Mount the host Docker socket (`-v /var/run/docker.sock:/var/run/docker.sock`). The sandbox containers are then **siblings** created by the host daemon, and three details matter:

1. **Bind-mount paths are resolved on the host.** When the server asks the daemon to mount `/workspace/app`, the daemon looks for `/workspace/app` on the *host*. Use one of these:
   - Mount the project at the **same absolute path** in the agent container as on the host (`-v "$PWD:$PWD" -w "$PWD"`). No extra config is needed. This is recommended.
   - Or tell the server how to translate paths: `RUNPROOF_HOST_PATH_MAP="/workspace=/home/me/project"`. Separate multiple entries with `;`; the longest prefix wins.
2. **Published ports land on the host.** A program started with `program_run` inside a docker sandbox (`sandbox_create { runtime: "docker", ports: [4210] }`) is published on the host's `127.0.0.1:4210`.
   - From an agent container, call it through `http://host.docker.internal:4210`. That host is in the default allowlist.
   - On Linux, also set `RUNPROOF_DOCKER_PUBLISH_HOST=172.17.0.1` (the docker0 gateway), so the port is reachable from containers without being exposed on the LAN.
3. **The egress proxy runs inside the agent container.** Sibling sandboxes cannot reach it at `host.docker.internal`. Pick one:
   - Use `network: "none"` for the sandbox (hard isolation, no egress at all).
   - Or put the agent and the sandboxes on one user-defined network and set `RUNPROOF_PROXY_BIND=0.0.0.0` plus `RUNPROOF_PROXY_CONTAINER_HOST=<agent container name>`.

> **Security:** mounting `docker.sock` gives the agent container root-equivalent control of the host. Only do it for agents you already trust at that level. Otherwise use `runtime: process`, or a Docker-in-Docker sidecar (section 3).

---

## 2. Agent on the host, MCP server in a container

Build the image once:

```bash
docker build -f docker/mcp-server/Dockerfile -t runproof-mcp:latest .
docker build -t runproof-sandbox:latest docker/sandbox   # only for runtime=docker
```

Register it with your client. Run this from the project the agent works on:

```bash
node apps/cli/dist/index.js install-config claude-code --docker   # or: claude | cursor | windsurf | vscode
```

That writes a stdio entry equivalent to:

```json
{
  "mcpServers": {
    "runproof": {
      "command": "docker",
      "args": [
        "run", "-i", "--rm",
        "-v", "/abs/project:/abs/project", "-w", "/abs/project",
        "-v", "/var/run/docker.sock:/var/run/docker.sock",
        "--add-host", "host.docker.internal:host-gateway",
        "-e", "RUNPROOF_CACHE_DIR=/abs/project/.sandbox/cache",
        "runproof-mcp:latest"
      ]
    }
  }
}
```

- `-i` without `-t` is required, because MCP stdio must not go through a TTY.
- The workspace is mounted at the same path, so the agent's absolute paths are valid inside the container, and the docker runtime needs no path map.
- Drop the `docker.sock` mount if you only want `runtime: process`.
- The image bundles Node 22, Go, Chromium (+ system libs), the Docker CLI and compose, so `browser_run`, Go projects and `service_start kind=compose` work out of the box.

When the client closes stdin, the server destroys every sandbox it created: containers, programs, services and proxies.

---

## 3. Docker-in-Docker sidecar (no host socket)

```yaml
# docker-compose.yml (sketch)
services:
  dind:
    image: docker:27-dind
    privileged: true
    environment: { DOCKER_TLS_CERTDIR: "" }
    volumes: [work:/work]
  agent:
    build: .
    environment:
      DOCKER_HOST: tcp://dind:2375
      RUNPROOF_RUNTIME: docker
      RUNPROOF_PROXY_BIND: 0.0.0.0
      RUNPROOF_PROXY_CONTAINER_HOST: agent
    volumes: [work:/work]
    working_dir: /work
volumes: { work: {} }
```

Both services see the workspace at `/work`, so paths agree. The inner daemon is isolated from the host.

---

## Sandbox image and hardening

`docker/sandbox/Dockerfile` (tag `runproof-sandbox:latest`, override with `RUNPROOF_DOCKER_IMAGE`) contains Node 22, pnpm, Go and Python.

Every sandbox container is started with these defaults:

- `--read-only` rootfs, `--tmpfs /tmp`, `HOME=/tmp`
- `--cap-drop ALL`, `--security-opt no-new-privileges`
- `--pids-limit`, `--memory`, `--cpus` from the sandbox limits
- `--user <uid>:<gid>` on Linux, so files written into the bind-mounted workspace stay owned by you (`RUNPROOF_DOCKER_MATCH_USER=0` to disable)
- package-manager caches (`npm`, `pnpm`, `yarn`, Go build/mod, pip) mounted from `RUNPROOF_CACHE_DIR` (default `~/.cache/runproof`), so the second install is fast (`sandbox_create { cache: false }` to opt out)

Optional seccomp profile: `RUNPROOF_SECCOMP_PROFILE=$PWD/docker/sandbox/seccomp-hardened.json`. It denies mount, namespaces, kernel modules, ptrace, keyring and mknod syscalls. A custom profile *replaces* Docker's default one, so review it before relying on it for hostile code.

## Environment variables relevant to Docker

| Variable | Default | Purpose |
| --- | --- | --- |
| `RUNPROOF_RUNTIME` | `process` | default runtime for `sandbox_create` |
| `RUNPROOF_DOCKER_IMAGE` | `runproof-sandbox:latest` | sandbox image |
| `RUNPROOF_HOST_PATH_MAP` | — | `/container/path=/host/path;…` for sibling containers |
| `RUNPROOF_DOCKER_PUBLISH_HOST` | `127.0.0.1` | interface that `ports` are published on |
| `RUNPROOF_DOCKER_MATCH_USER` | `1` | run as the invoking uid:gid (Linux) |
| `RUNPROOF_SECCOMP_PROFILE` | — | absolute path to a seccomp JSON profile |
| `RUNPROOF_PROXY_BIND` | `127.0.0.1` | egress proxy listen address. On Linux with docker sandboxes use the docker0 gateway (`172.17.0.1`), not `0.0.0.0`, so the proxy is not reachable from the LAN |
| `RUNPROOF_PROXY_CONTAINER_HOST` | `host.docker.internal` | how a sandbox container reaches the proxy |
| `RUNPROOF_CACHE_DIR` | `~/.cache/runproof` | shared dependency cache root |
