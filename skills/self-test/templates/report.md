# Report Template — Final Message

Use this shape for the message you send the user. Substitute the bracketed slots. Delete lines that don't apply.

---

**Status:** <PASS | PARTIALLY_VERIFIED | FAIL> — <one-sentence why>.

**Ticket:** <KEY-123> — <summary>. AC source: <jira:KEY-123 | confluence:<pageId>@<version> | user>. (Delete when there is no ticket.)

```
SELF-TEST REPORT

Build         <PASS | FAIL | NOT_RUN>
Static        <PASS | FAIL | NOT_RUN>
Unit          <PASS | FAIL | NOT_RUN>  <passed>/<total>
Integration   <PASS | FAIL | NOT_RUN>  <passed>/<total>
API           <PASS | FAIL | NOT_RUN>  <passed>/<total>
E2E           <PASS | FAIL | NOT_RUN>  <passed>/<total>
Security      <PASS | FAIL | NOT_RUN>  <passed>/<total>
Regression    <PASS | FAIL | NOT_RUN>
Adversarial   <PASS | FAIL | NOT_RUN>  <passed>/<total>
Coverage      <percent> (baseline <percent-or-"none">)

Final status  <PASS | PARTIALLY_VERIFIED | FAIL>
```

### Acceptance criteria

Copy from `report.ac_matrix`. Every AC gets a row, including the ones nothing covers.

| AC   | Criterion   | Covered by                                 | Status            |
| ---- | ----------- | ------------------------------------------ | ----------------- |
| AC-1 | <criterion> | `<result id>` / `<result id>::<case name>` | passed            |
| AC-2 | <criterion> | —                                          | manual — <reason> |
| AC-3 | <criterion> | —                                          | **not_covered**   |

### Failures

- [`<file>`](<repo-relative-path>:<line>) — `<shortest decisive error line, quoted>`
  Root cause: <one-sentence hypothesis or confirmed cause>.
  Fix: <what was changed | what remains>.

### Not run

- <level> — <reason>. Recovery: `<exact command or action>`.

### Artifacts

- `<path/to/screenshot.png>`
- `<path/to/trace.zip>`
- `<path/to/coverage.html>`

### Notes

- <out-of-scope findings, if any — see scope-discipline.md>
- <suggested follow-ups, if any>

### Next step (only when status is not PASS)

<the one action that would move the run forward>
