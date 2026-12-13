# RFC — Ticket-first self-test

> **Status:** `DRAFT` — collected from field feedback running the skill + MCP on MM-2527 (RAC Segmentation). Not yet scheduled. Items use the same shape as [`roadmap.md`](roadmap.md).

## Why

Today the toolkit is strong at *running checks* (`sandbox_*`, `test_run`, `contract_run`, `report`) and weak at *knowing what the checks are for*. In practice a self-test starts from a ticket, and the verdict a human wants is "did this change satisfy the ticket's acceptance criteria", not "did jest exit 0".

Target flow:

```
Detect ticket → Resolve context (Jira + PRD) → Scope code → Run checks → Map to AC → Report (+ optional Jira update)
```

The two thinnest links are **Detect ticket** and **Map to AC**.

### What happened on MM-2527

| Stage | What the agent did | Gap |
| --- | --- | --- |
| Detect | Parsed `MM-2527` from a Jira URL by hand | No detection from branch / commit / PR; no validation |
| Resolve | Read summary/status/epic via Jira MCP; description + AC empty | Did not fall back to the Confluence PRD (Epic MM-2447, "PRD RAC Segmentation") where the Given/When/Then AC live |
| Scope | Found `manage-segmentation` from codebase knowledge | Not derived from `git diff` or ticket keywords |
| Run | Improvised: Playwright vs `browser_run`, port 3105, stubbed Unleash | No written run matrix, no host-vs-sandbox browser rule |
| Report | Pass/fail per suite | No `ticket_key`, no row like "AC-3: covered by `mm-2527-rac-segmentation.spec.ts` → passed" |

The missing layer is not "more browser testing" — it is **ticket → AC → scope → evidence → report**.

## Design principles

1. **The MCP server stays a local executor.** It never calls Jira/Confluence and holds no Atlassian credentials (consistent with the Non-goals in `roadmap.md` and the egress policy). Resolving a ticket is the agent's job via the Atlassian MCP; the server only *accepts* ticket/AC data and *validates* it.
2. **Deterministic first.** Ticket detection, AC extraction from structured text, and scope-from-diff are pure functions with tests. `semantic_evaluate` is only used for narrative AC and never counts as a pass.
3. **Ask once, don't assume.** Ambiguous ticket key → one question to the user, not a guess.
4. **Every AC gets a row.** An AC with no covering check is visible as `not_covered`, and it downgrades the final status.
5. **Writes to Jira are opt-in and confirmed.** Never a side-effect of running a self-test.

---

## Priority 0 — Makes the flow whole

### T0.1 `ticket_detect` tool `PLANNED`

**Problem.** Ticket keys live in the chat, branch name, last commit, and PR title, but nothing reads them. The agent parses URLs by hand and ignores the branch.

**Surface.**
- Tool: `ticket_detect`
- Input: `{ sandbox_id?, workspace?, hints?: string[], project_keys?: string[], base_ref?: string }`
  - `hints`: raw strings the agent already has (Jira URL, chat text).
  - `project_keys`: allowlist (e.g. `["MM"]`), falls back to `RUNPROOF_TICKET_PROJECTS`.
- Sources, in priority order:
  1. `hints` (Jira URL `…/browse/KEY-123`, `selectedIssue=KEY-123`, bare key)
  2. `git rev-parse --abbrev-ref HEAD` (`feat/MM-2527-rac-segmentation`)
  3. `git log -1 --format=%s%n%b` and commits in `base_ref...HEAD`
  4. `gh pr view --json title,body,headRefName` (only if `gh` is present; `not_run` otherwise)
- Regex: `\b([A-Z][A-Z0-9]+)-(\d+)\b`, normalised to upper case, filtered by `project_keys`.
- Output:

  ```jsonc
  {
    "key": "MM-2527",            // null when ambiguous or none
    "confidence": "high",        // high | medium | low | none
    "candidates": [
      { "key": "MM-2527", "sources": ["hint:url", "branch", "commit"] },
      { "key": "MM-2469", "sources": ["commit"] }
    ],
    "question": null             // set when the agent must ask the user
  }
  ```

- Confidence rules: `high` = hint or branch, agreed by any other source; `medium` = single source; `low` = only in older commits; multiple distinct keys at the top source ⇒ `key: null` + `question`.
- Jira "Development" panel is explicitly **not** a source (often stale).

**Acceptance.**
- Unit tests: URL variants, lower-case branch (`feat/mm-2527-x`), key in commit body, conflicting keys → `question` set, project allowlist filters `UTF-8` / `ISO-8601` false positives.
- Runs in a repo with no `gh` and reports that source as `not_run`, not an error.

---

### T0.2 Skill: ticket-first entrypoint `PLANNED`

**Problem.** Without written rules the agent improvises: which source wins, where AC come from, which browser runner to use, whether to hit live SSO.

**Surface.** New files in `skills/self-test/`:

- `playbooks/ticket.md` — the ordered procedure:
  1. **Detect** — call `ticket_detect` with the chat text as `hints`. If `question` is set, ask it verbatim and stop. Priority: URL > branch > commit > ask.
  2. **Resolve** — via Atlassian MCP: issue (summary, status, type, epic, links, description, AC custom field, QA fields). Expand scope to parent, subtasks and `relates to` links (e.g. MM-2469) — read only, one level deep.
  3. **AC fallback chain** — Jira AC field → Jira description → Confluence page linked from issue or epic (search by epic key / PRD title) → ask the user to paste AC. Record which source was used; never silently proceed with zero AC.
  4. **Scope** — call `scope_from_changes` (T0.3), then `test_discover` on the suggested paths.
  5. **Run matrix** — unit → type-check → lint → (UI touched?) e2e. Always pass `parser` to `test_run` so results are per case.
  6. **Map** — assign each check / case to AC ids (T0.4). AC that cannot be automated are `manual` with a reason.
  7. **Report** — `report` with `ticket` + `ac` (T0.4). Use `templates/report.md` ticket section.
  8. **Write-back** — only if the user asks (T2.1).
- `references/ticket-context.md` — AC source chain, how to cite sources (`jira:MM-2527#customfield_…`, `confluence:<pageId>@<version>`), AC id convention (`AC-1…`, stable within a ticket, order of appearance).
- `references/e2e-testing.md` addendum — browser decision rule: `browser_run` inside the sandbox when network policy allows the app URL; otherwise host Playwright via `test_run` with `parser: "playwright"`; never switch silently, state which one in the report.
- Explicit non-goals in the playbook: no UAT against live SSO / production-like environments unless the user asks; no editing Jira fields during the run; no feature-flag changes in shared environments (stub locally, note it in the report).
- `SKILL.md` Phase 1 gets one line: "If the task references a ticket, follow `playbooks/ticket.md` first."

**Acceptance.** Walkthrough of MM-2527 against the playbook produces a report where every AC from the PRD has a row, and the AC source is cited.

---

### T0.3 `scope_from_changes` tool `PLANNED`

**Problem.** Scope comes from the agent's memory of the codebase. It should come from the diff, refined by the ticket.

**Surface.**
- Tool: `scope_from_changes`
- Input: `{ sandbox_id, base_ref?: string /* default: merge-base with main */, keywords?: string[] }`
  - `keywords`: from the ticket summary/epic (`segmentation`, `rac`), supplied by the agent.
- Steps: `git diff --name-status <base>...HEAD` (+ uncommitted), group by top-level feature directory, find related tests by (a) co-located `*.test.*`/`*.spec.*`, (b) same feature directory, (c) test files whose name or path contains a keyword or the ticket key (`mm-2527-*.spec.ts`).
- Output:

  ```jsonc
  {
    "base": "origin/main",
    "changed_files": [{ "path": "src/features/manage-segmentation/…", "status": "M" }],
    "features": ["manage-segmentation"],
    "suggested_tests": [
      { "path": "src/features/manage-segmentation/__tests__/…", "reason": "co-located", "framework": "jest" },
      { "path": "e2e/mm-2527-rac-segmentation.spec.ts", "reason": "ticket key in filename", "framework": "playwright" }
    ],
    "suggested_commands": [
      { "level": "unit", "command": "pnpm jest src/features/manage-segmentation", "parser": "jest" },
      { "level": "e2e",  "command": "pnpm playwright test e2e/mm-2527-rac-segmentation.spec.ts", "parser": "playwright" }
    ],
    "ui_touched": true
  }
  ```

- Reuses `test_discover` for framework detection and filter syntax; does not run anything.

**Acceptance.** On a fixture repo with a feature dir + co-located test + key-named e2e spec, both tests are suggested with the right reasons; unrelated features are not.

---

### T0.4 Report: `ticket` block + AC matrix `PLANNED`

**Problem.** `report` has no notion of a ticket or of acceptance criteria, so the output cannot answer "is MM-2527 done".

**Surface.** `ReportInputSchema` gains optional fields:

```ts
ticket: z.object({
  key: z.string(),                       // "MM-2527"
  summary: z.string().optional(),
  url: z.string().optional(),
  epic: z.string().optional(),           // "MM-2447"
  related: z.array(z.string()).optional(),
  sources: z.array(z.object({            // where AC / context came from
    kind: z.enum(["jira", "confluence", "user", "other"]),
    ref: z.string(),                     // issue key, page id@version, "chat"
    note: z.string().optional(),
  })).optional(),
}).optional(),

ac: z.array(z.object({
  id: z.string().regex(/^AC-\d+$/),
  criterion: z.string(),
  covered_by: z.array(z.string()).default([]), // result ids or "<result id>::<case name>"
  manual: z.object({ reason: z.string() }).optional(),
  not_applicable: z.object({ reason: z.string() }).optional(),
})).optional(),
```

Report output gains `ticket` (echoed) and `ac_matrix`:

| AC | Criterion | Covered by | Status |
| --- | --- | --- | --- |
| AC-1 | Given segment list, when filter by RAC… | `unit-manage-segmentation::filters by rac` | passed |
| AC-2 | … | `e2e-mm-2527::creates segment` | failed |
| AC-3 | … | — | manual (SSO-only flow) |
| AC-4 | … | — | **not_covered** |

Status per AC is derived, not declared:
- `passed` — every `covered_by` reference resolved and passed.
- `failed` — any referenced result/case failed.
- `not_run` / `blocked` — propagated from the referenced result.
- `manual` / `n_a` — declared, reason required.
- `not_covered` — no references and no manual/n_a.
- `unresolved_ref` — a `covered_by` id that does not exist in `results` (typo guard).

Final status rule change: if `ac` is present and any AC is `not_covered`, `unresolved_ref`, `not_run` or `manual`, final status is at most `partially_verified`. `semantic_evaluate` results referenced from an AC show as `llm_judgment` and follow the existing rule (never promote to `passed`).

`templates/report.md` gains a "Ticket" header (key, summary, sources) and the AC table above; `format.ts` in the CLI prints it.

**Acceptance.**
- Unit tests for each derived status, including a `::case` reference into `cases[]` from a parsed Playwright run.
- A report with all checks green but one `not_covered` AC is `partially_verified`.
- Report without `ticket`/`ac` is byte-identical to today (backward compatible).

---

## Priority 1 — Make it repeatable

### T1.1 Contract v3: `ticket`, `sources`, `ac` `PLANNED`

**Problem.** Mapping lives only in the agent's head for one session. It should be a file that CI and the next agent can re-run.

**Surface.** `ContractSchema.version` accepts `3`; v1/v2 unchanged.

```yaml
version: 3
name: MM-2527 RAC segmentation
ticket:
  key: MM-2527
  epic: MM-2447
  related: [MM-2469]
sources:
  - kind: jira
    ref: MM-2527
  - kind: confluence
    ref: "123456789@14"        # page id @ version the AC were copied from
    note: PRD RAC Segmentation
ac:
  - id: AC-1
    criterion: "Given …, when …, then …"
  - id: AC-2
    criterion: "…"
  - id: AC-3
    criterion: "…"
    manual: { reason: "needs live SSO" }
steps:
  - id: unit_seg
    kind: test
    type: unit
    command: pnpm jest src/features/manage-segmentation
    parser: jest
    covers: [AC-1]
  - id: e2e_mm2527
    kind: test
    type: e2e
    command: pnpm playwright test e2e/mm-2527-rac-segmentation.spec.ts
    parser: playwright
    covers:
      - AC-2
      - { ac: AC-1, case: "shows RAC filter chip" }
```

- `covers` lives on the step (next to the evidence), not in a separate `ac_mapping` block — one place to edit, and the runner can reject unknown AC ids at load time.
- `contract_run` passes `ticket` + derived `ac` straight into `report`.
- New template `templates/self-test-ticket.yaml`.

**Acceptance.** Loader rejects `covers: [AC-9]` when AC-9 is not declared; running the example contract yields the same `ac_matrix` as T0.4.

---

### T1.2 `ac_extract` tool (deterministic) `PLANNED`

**Problem.** AC in Confluence are Given/When/Then prose or checklists; the agent re-types them and numbering drifts between runs.

**Surface.**
- Tool: `ac_extract`
- Input: `{ text: string, format?: "markdown" | "adf" | "storage", start_id?: number }` — the agent passes the page/issue body it already fetched.
- Recognises: Given/When/Then blocks (incl. `And`), `- [ ]` checklists, numbered lists under an "Acceptance Criteria" heading, tables with a criterion column.
- Output: `{ items: [{ id: "AC-1", criterion, raw, kind: "gwt" | "checklist" | "list" | "table" }], unparsed_sections: string[] }`.
- Pure function; no network.

**Acceptance.** Fixtures from a GWT PRD page, a Jira checklist, and a mixed page produce stable ids across repeated calls; unrecognised sections are returned, not dropped.

---

### T1.3 Per-case evidence by default `PLANNED`

**Problem.** Parsers exist (roadmap 6.1) but the skill does not tell the agent to use them, so reports show one row per suite and AC can only point at whole suites.

**Surface.**
- Skill: `test_run` examples always include `parser`; `references/framework-adapters.md` lists the reporter flags per framework (`jest --json --outputFile`, `playwright --reporter=json`).
- `scope_from_changes.suggested_commands` already includes `parser`.
- `report` warns (`notes`) when an AC references a result that has no `cases` and the framework supports a parser.

**Acceptance.** MM-2527-style run reports per-case rows for both jest and Playwright.

---

### T1.4 Docs: browser runner in sandbox vs host `PLANNED`

**Problem.** Agents flip between `browser_run` and host Playwright, and between `network: restricted` and `open`, without saying so.

**Surface.** `docs/docker.md` + `references/e2e-testing.md`: decision table (app reachable from sandbox? Chromium installed? feature-flag service stubbed?), required env (port, base URL), and the rule that the report states which runner was used and which services were stubbed (e.g. Unleash).

---

## Priority 2 — Close the loop

### T2.1 Jira write-back (opt-in) `PLANNED`

**Surface.** Skill step only (agent uses Atlassian MCP; server unchanged):
- Render a comment from the report: ticket, commit SHA, AC matrix, artifact paths (screenshots, traces).
- Optionally set a QA field (e.g. `[QA] Devbox`) — field id from project config, not guessed.
- **Always show the exact comment/field change and ask for confirmation first.** Never transition issue status.

### T2.2 `report_diff` per ticket `PLANNED`

**Surface.** `baseline_save` key defaults to `<ticket>@<branch>` when `ticket` is present; `report_diff` compares AC matrices as well as tests ("AC-2 passed → failed").

### T2.3 `semantic_evaluate` for narrative AC only `PLANNED`

**Surface.** Skill rule: use it only for AC that are copy/UX wording ("message is clear to the user") and only alongside a real assertion that captured the evidence. Shown as `llm_judgment` in the AC matrix; never satisfies an AC alone.

---

## Out of scope

- Storing Atlassian credentials in the MCP server or calling Jira/Confluence from it.
- Automatic Jira transitions or field edits.
- UAT against live SSO / shared environments unless the user asks.
- Generating tests from AC (separate concern; this RFC only maps existing checks).

## Sequencing

1. **T0.1 `ticket_detect` + T0.2 skill playbook** — biggest behaviour change, smallest code.
2. **T0.4 report AC matrix** — makes the output answer the real question.
3. **T0.3 `scope_from_changes`** — removes the "agent guesses folder" step.
4. **T1.1 contract v3 + T1.3 per-case default** — repeatable in CI.
5. **T1.2 `ac_extract`, T1.4 docs**, then P2.

## Open questions

- AC custom field id differs per Jira project — config file (`.runproof.json` `ticket.acField`) or discover via `getJiraIssueTypeMetaWithFields` each run?
- Should `not_covered` AC make the CLI exit non-zero under `--strict`? (Proposal: yes.)
- One ticket per report, or allow a parent + subtasks roll-up?
