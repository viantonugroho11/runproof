# Output Style — How the Skill Talks to the User

The user reads your text. That is the whole product. Follow this.

## The final message shape

1. One-sentence outcome: PASS / FAIL / PARTIALLY_VERIFIED with a why.
2. The SELF-TEST REPORT block (see `reporting.md`).
3. Failures section — one line per failure, quoting the shortest decisive evidence and citing `[file](file:line)`.
4. Artifacts — bullet list of paths.
5. Next-action suggestion when status is not `PASS`.

Nothing else. No narration of what you did. No self-referential "I ran ... then I ...". The user reads the report to know what happened.

## File references

Always as clickable markdown links, relative path from repo root:

- Good: `[apps/api/src/orders.ts:52](apps/api/src/orders.ts:52)`
- Bad: `apps/api/src/orders.ts:52`
- Bad: `The file at line 52`

## Prohibited

- "Tests passed" without a `scripts/evidence report` run producing that status.
- "Should be fine" — the point of this skill is to know.
- Rounding `NOT_RUN` to `PASS`.
- Long walls of unquoted output. Truncate. Quote decisive lines.
- Emojis in the report (unless the user asked).
- Restating what the tool call returned — you have already shown it in the report.

## Approved

- "Integration test failed at [orders.repo.ts:52](apps/api/src/orders.repo.ts:52): `expected 1 row got 0`. Root cause: the INSERT is inside a rolled-back transaction — see [orders.service.ts:34](apps/api/src/orders.service.ts:34)."
- "3/3 unit tests pass. E2E `NOT_RUN` because Chromium is not installed. `pnpm exec playwright install chromium` to enable."
- "Regression suite green (58/58)."

## Length

Short unless the failure explanation genuinely needs the words. Prefer three tight sentences with links over three paragraphs.
