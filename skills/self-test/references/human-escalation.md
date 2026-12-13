# Human Escalation — When to Stop and Ask

The agent runs autonomously up to bright lines. Cross one, stop and ask.

## Bright lines

Ask the human before ANY of these:

1. **Production access.** Setting `RUNPROOF_ALLOW_PROD=1`, adding a real production hostname to `RUNPROOF_ALLOW_HOSTS`, or configuring the sandbox with prod credentials.
2. **Destructive DB operations.** Any `DROP DATABASE`, `TRUNCATE`, or migration marked "destructive" — even on a test DB, if the database name is ambiguous.
3. **Secret material.** Anything that would require pasting a token, private key, or password.
4. **Scope expansion.** The contract needs to be widened to complete the task (see `scope-discipline.md`).
5. **Ambiguous requirements.** Two reasonable interpretations of the request; the test contract can't be written without picking.
6. **Cost.** Steps that would take > 15 minutes wall-clock, or > 5 minutes of external service billing.
7. **Irreversible external action.** Publishing to npm, pushing to `main`, closing/merging a PR, sending emails.
8. **Bypassing a policy.** The command policy denied something, but you believe the deny is wrong.
9. **Third-party quotas.** Running load tests, e2e that fans out, or anything with API rate implications.
10. **Retry budget exhausted.** Three iteration attempts (fix → rerun) failed for the same root cause.

## How to ask

- One clear question. Options with defaults, not open-ended.
- Say what you have already tried and what you observed.
- Say what you'll do next in each option.

Example:

> The `POST /orders` endpoint fails only when the DB has > 100 orders — I've reproduced twice. To dig deeper, I need to seed 100k rows, which will take ~4 min and 200 MB of disk in the sandbox.
>
> - **Continue and seed** — I run the seed and finish this task.
> - **Bail** — I stop, and you handle it manually.
> - **Different repro** — you suggest a smaller repro.

## What is NOT an escalation trigger

- Test fails once, passes on rerun — investigate as a flake first (see `nondeterminism.md`).
- MCP tool returns `not_run` — try recovery from `tool-not-available.md` first.
- One assertion off by one — read the code, fix it.
- Unfamiliar language — search the codebase and framework docs.
