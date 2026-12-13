# Evidence

Every execution produces evidence — reason from that, not from what you expect the code to do.

## What counts as evidence

- Exit code (from `command_run` / `test_run`).
- Stdout / stderr (truncated to 200 KB by default).
- HTTP status + response body (from `http_request`).
- Assertion result object (from `scripts/evidence assert`).
- Browser screenshot (from `browser_run`).
- Browser console messages / network errors.
- Playwright trace (`trace: true`).
- Service logs (from `service_logs`).

## Deterministic first

Use `scripts/evidence assert` for anything with a well-defined comparison: equals, contains, regex, http_status, json_path, json_schema, exit_code, stdout_contains. This is a pure function — no LLM, no I/O, no ambiguity.

## LLM evaluation

Reserve LLM judgment for semantic questions where no deterministic check exists — generated prose quality, docs clarity, semantic equivalence between two phrasings. When you use LLM judgment, tag the result as `llm_judgment` in the evidence array and NEVER report it as an equivalent of a deterministic pass.

### Narrative acceptance criteria

Some AC are about wording or clarity ("the error message tells the user what to do"). For those only:

1. Capture the actual text with a real check first (`browser_run` screenshot + `assert_visible`, `http_request` body, a unit test's snapshot). That check goes in `covered_by`.
2. Judge the captured text against the criterion yourself, and put the verdict on the AC as `llm_judgment: { verdict, explanation }`.

`scripts/evidence report` treats it as a second opinion, never as evidence:

- No `covered_by` and only a judgment → `manual` (needs a check or human sign-off), even when the verdict is `pass`.
- Checks passed but the verdict is `fail` / `unclear` → `unknown`, with the explanation.
- Checks passed and the verdict is `pass` (or `not_run`) → `passed`.

Don't use it for AC that can be asserted: counts, visibility, status codes, field values, ordering.

## Truncation

If a log or body is truncated, mark it explicitly. Ambiguity from truncation is `UNKNOWN`, not `PASS`.
