# Reporting

The final message to the user is where honesty compounds or breaks. Follow this template exactly.

## The SELF-TEST REPORT block

Always emit as a fenced or plain block, one line per level:

```
SELF-TEST REPORT

Build         PASS
Unit          PASS 42/42
Integration   PASS 18/18
API           PASS 12/12
E2E           PASS 5/5
Regression    PASS
Adversarial   PASS 7/7
Coverage      82.4%

Artifacts
- artifacts/sb_abc/screenshot-dashboard.png
- artifacts/sb_abc/trace.zip

Final status  PASS
```

If any level didn't run, show it explicitly:

```
E2E           NOT_RUN — playwright chromium not installed
Final status  PARTIALLY_VERIFIED
```

If any level failed, show it and the shortest decisive failure line:

```
Integration   FAIL 17/18 — orders.repo.test.ts:52 expected 1 row got 0
Final status  FAIL
```

## Status matrix

| Signal                                                      | Report as |
| ----------------------------------------------------------- | --------- |
| Test ran and passed                                         | `PASS`    |
| Test ran and failed                                         | `FAIL`    |
| Test should have run but couldn't (missing tool/dep/policy) | `NOT_RUN` |
| Test blocked by dependency failure (DB won't start)         | `BLOCKED` |
| Evidence ambiguous (truncated output, no exit code)         | `UNKNOWN` |

Final status:

- All `PASS` → `PASS`.
- Any `FAIL` → `FAIL`.
- Any `NOT_RUN | BLOCKED | UNKNOWN` and no `FAIL` → `PARTIALLY_VERIFIED`.

**Never round `NOT_RUN` up to `PASS`.**

## Quoting evidence

When explaining a failure, cite the shortest decisive line + file:line reference:

- `[src/orders/repo.ts:52](apps/api/src/orders/repo.ts:52)` — clickable in-app link
- Quote the assertion or error line verbatim, in quotes.
- Do NOT paste 500 lines of stack; paste 3.

## Prohibited phrases

- "Tests passed" — without a `scripts/evidence report` result in hand.
- "Should work now" — the whole point of this skill is to know, not to guess.
- "Verified" for a level that returned `NOT_RUN`.
- "Fixed" for a bug without a failing-then-passing test.

## Approved phrases

- "3/3 unit tests pass; e2e NOT_RUN because Chromium is not installed. Overall status PARTIALLY_VERIFIED."
- "The `POST /orders` returns 400 for `amount=-1` as required (evidence: http_status assertion at ..., http_request response body)."
- "Regression suite green; no previously-passing test failed."
