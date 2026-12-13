# When a Tool Isn't Available

An MCP tool may return `not_run`, error out, or be missing entirely (Docker daemon not running, Playwright browsers not installed, `db_query` not shipped yet). Silent skip is not acceptable.

## Playwright / `browser_run`

Symptom: returns `{ status: "not_run", reason: "playwright not installed..." }` or `chromium not installed`.

Response:

1. Attempt one recovery: `command_run { command: "pnpm exec playwright install chromium" }` if the repo has `@playwright/test`.
2. Retry `browser_run` once.
3. If still not runnable, mark the e2e level `NOT_RUN` with reason, set final status `PARTIALLY_VERIFIED`, and surface the exact recovery command in the report.

## Docker runtime

Symptom: `sandbox_create { runtime: "docker" }` fails with "docker daemon unavailable".

Response:

1. Do NOT silently fall back to `process`. State it: "Docker unavailable, falling back to process runtime — isolation reduced."
2. If the change specifically needs container isolation (untrusted code, host modification), bail and ask the user.

## `db_query` (planned)

Until the primitive lands, use `command_run` with the DB CLI. If the CLI isn't installed:

1. Try `service_start` to bring the DB up (compose is preferred; usually the CLI is bundled in the image).
2. If that's not possible, mark DB assertions `NOT_RUN` with reason and surface which primitive is missing.

## Missing binaries

`go`, `python`, `mvn`, etc. — probe with `command_run { command: "which <bin>" }` before assuming availability. If missing:

- Ask whether the user wants you to install (usually the answer is no in CI).
- Mark the affected level `NOT_RUN` and describe the gap.

## Do not

- Skip and stay quiet.
- Report PASS when the level was `NOT_RUN`.
- Invoke an unrelated tool as a fake substitute (`command_run curl` instead of `http_request`; you lose policy).
- Loop retries hoping the tool appears.
