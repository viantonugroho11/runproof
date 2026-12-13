# Playbook — Self-test a ticket

Use when the task names a ticket (Jira URL, `MM-2527`, "self-test this ticket") or the branch/commits carry a ticket key. The goal is not "tests passed"; it is "every acceptance criterion of this ticket has evidence, or is honestly marked otherwise".

```
Detect → Resolve context → Scope → Run → Map to AC → Report → (Write-back, only if asked)
```

## 1. Detect

Collect the texts with `command_run` (`git branch --show-current`, `git log -20 --format=%s%n%b`), then pipe everything you have into `scripts/evidence detect-ticket`:

```json
{
  "texts": [
    { "kind": "hint", "text": "<the user's message, incl. any Jira URL>" },
    { "kind": "branch", "text": "<branch name>" },
    { "kind": "commits", "text": "<git log output>" }
  ],
  "project_keys": ["MM"]
}
```

- `key` set and `confidence` is `high` or `medium` → continue.
- `question` set → ask it **verbatim**, once, and wait. Do not pick a candidate yourself.
- `confidence: "low"` with a key → say which key you are using and why, before continuing.

Source priority is fixed: hint (URL/chat) > branch > last commit > PR > older commits. The Jira "Development" panel is not a source; it is often stale.

## 2. Resolve context

Use the Atlassian MCP (read only). See [`../references/ticket-context.md`](../references/ticket-context.md) for field details.

1. Issue: summary, type, status, epic/parent, issue links, description, the AC custom field, QA fields.
2. Expand one level: parent/epic, subtasks, `relates to` links. Read them; do not recurse further.
3. AC fallback chain. Stop at the first source that yields criteria:
   1. AC custom field
   2. Description ("Acceptance Criteria" heading, Given/When/Then, checklist)
   3. Confluence: pages linked from the issue or its epic, then CQL search by epic key and PRD title
   4. Ask the user to paste the AC
4. Number the criteria `AC-1…AC-n` in order of appearance. Record the source for the report (`jira:MM-2527`, `confluence:<pageId>@<version>`, `user`).

Never proceed with zero AC silently. If you have to, the report says "no AC found" and the status is `PARTIALLY_VERIFIED`.

## 3. Scope

1. `command_run { command: "git diff --name-only $(git merge-base HEAD origin/main)" }` plus `git status --porcelain` for uncommitted files.
2. `test_discover` for the test files.
3. Pipe both into `scripts/evidence scope`:

```json
{
  "changed": ["src/segmentation/rac.ts"],
  "tests": ["<test_discover paths>"],
  "ticket_key": "MM-2527",
  "keywords": ["segmentation", "rac"]
}
```

Keywords come from the ticket summary and epic, not from your guess of the folder. Read `suggested` and their `reasons`. If `notes` says the changed files have no related tests, that is a finding for the report, not a reason to skip.

## 4. Run

Order, stopping to fix on a real failure:

1. Unit (the `suggested_commands` with level `unit`)
2. Type-check / lint as CI does (mirror CI; don't invent)
3. E2E when `ui_touched` is true or an AC describes a user journey

Always pass the `parser` from `suggested_commands` to `test_run`, so you can map single test cases to AC. For the browser runner choice (sandbox `browser_run` vs host Playwright), follow [`../references/e2e-testing.md`](../references/e2e-testing.md) and state which one you used.

## 5. Map to AC

For each AC decide, from what actually ran:

- `covered_by: ["<result id>"]` or `["<result id>::<test case name>"]` when a check exercises it.
- `manual: { reason }` when it can only be verified by a human (live SSO, third-party UI, visual sign-off).
- `not_applicable: { reason }` when it genuinely doesn't apply to this change (e.g. a mobile-only AC on a web ticket).
- Nothing, when you have no evidence. That shows as `not_covered`; don't hide it.

Don't map a test to an AC because the names look alike. Read the test body and confirm it asserts what the criterion says.

## 6. Report

```json
scripts/evidence report  # stdin:
{
  "results": [...],
  "sandbox_id": "...",
  "ticket": { "key": "MM-2527", "summary": "...", "epic": "MM-2447", "related": ["MM-2469"],
              "sources": [{ "kind": "confluence", "ref": "123456789@14", "note": "PRD RAC Segmentation" }] },
  "ac": [{ "id": "AC-1", "criterion": "...", "covered_by": ["e2e::creates segment"] }, ...]
}
```

Render with [`../templates/report.md`](../templates/report.md), including the Ticket line and the AC table. Any AC that is not `passed`/`n_a` keeps the final status at `PARTIALLY_VERIFIED`; say which ones and why.

## 7. Write-back (only when the user asks)

Posting a comment or setting a QA field on the ticket is an outward action. Show the exact comment/field change first and wait for a yes. Never transition the issue.

Follow [`../references/ticket-writeback.md`](../references/ticket-writeback.md) for the rules and the comment template.

## Non-goals

- UAT against live SSO, staging with real accounts, or any shared environment, unless the user asks for it.
- Editing Jira fields or status during the run.
- Toggling feature flags in shared services. Stub them locally (e.g. an Unleash stub) and list what you stubbed in the report.
- Writing new tests just to fill AC rows. If coverage is missing, report `not_covered` and propose the test; write it only if that's part of the task.
