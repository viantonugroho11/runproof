# The Self-Test Skill

Source: [`skills/self-test/SKILL.md`](../skills/self-test/SKILL.md)

## Install

```bash
node apps/cli/dist/index.js install-skill cursor   # ~/.cursor/skills/self-test
node apps/cli/dist/index.js install-skill claude   # ~/.claude/skills/self-test
node apps/cli/dist/index.js install-skill codex    # ~/.codex/skills/self-test
node apps/cli/dist/index.js install-skill agents   # ~/.agents/skills/self-test
```

- The default is a symlink, so the skill follows the repository. Use `--copy` for a snapshot.
- Cursor discovers skills in `~/.cursor/skills/` for every project. It also reads `~/.claude/skills/`, so one install covers both.
- The command refuses to replace a `self-test` skill that it did not install itself.

Pair it with the MCP server:

```bash
node apps/cli/dist/index.js install-config cursor
```

## Install manually (Claude Code)

```
mkdir -p ~/.claude/skills/self-test
cp -r skills/self-test/* ~/.claude/skills/self-test/
```

Or symlink for hot-editing:

```
ln -s "$(pwd)/skills/self-test" ~/.claude/skills/self-test
```

## Structure

- `SKILL.md` — the entry point the agent reads. Phases 1–7 and the golden rules.
- `references/*.md` — loaded on demand for deeper guidance (test strategy, regression, adversarial, e2e, evidence, failure analysis).
- `templates/self-test.yaml` — the machine-readable test contract format.

## What the skill enforces

- Never claim "tests passed" unless a real MCP tool call produced a passing result.
- Distinguish PASS / FAIL / NOT_RUN / BLOCKED / UNKNOWN in the final report.
- Choose minimum sufficient test levels — don't run e2e for a helper change.
- Read failure evidence before touching code. No blind reruns.
- E2E is mandatory for real user journeys (login, checkout, dashboard, permissions).
- Deterministic assertions preferred; LLM judgment only for semantic checks and always labelled.

## Agents running in Docker

The skill is plain Markdown, so copy or mount `skills/self-test` into the agent's skills directory inside the container, for example `/root/.claude/skills/self-test`. For the MCP side, see [docker.md](docker.md).

## Tools the skill relies on (v0.3.0)

The skill points the agent at:

- `test_run { runs, mode: "detect_flake" }` instead of blind reruns (the server also enforces a retry budget);
- `parser` for per-test-case evidence;
- `http_request` → `request_id` → `log_search { request_id }` → `report.failures[].related_evidence` for failing requests;
- `scripts/evidence report-diff` against `.sandbox/history/latest.json` to catch regressions;
- the contract's steps, walked with the executor tools, when the repository ships a `self-test.yaml` (`ai-self-test run` does the same from a terminal).

Recipes: [`references/tool-cookbook.md`](../skills/self-test/references/tool-cookbook.md) (9–14).
