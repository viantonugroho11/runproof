# Getting started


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


## Next

- [Architecture](./architecture): how the server, Skill and CLI split the work.
- [MCP tools](./mcp-tools): every tool and its inputs.
- [Security](./security): the sandbox and policy model.
