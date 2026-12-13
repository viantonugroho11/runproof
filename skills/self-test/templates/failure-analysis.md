# Failure Analysis Template

Use this shape as a note while working through a failing test. Not shown to the user, but keeps your reasoning honest.

---

**Symptom**

- Test: `<test file:line>`
- Assertion: `<what was expected vs actual>`
- Reproducible: <yes / no / intermittent>
- First seen: <this run | earlier commit>

**Evidence**

- Exit code: `<n>`
- Stdout tail (decisive line only): `<quoted>`
- Stderr tail: `<quoted>`
- Service logs (relevant slice): `<quoted>`
- HTTP response: `<status>` `<body slice>`
- Screenshot: `<path>`

**Hypotheses** (ranked)

1. `<most likely root cause>` — supporting evidence: `<...>`
2. `<alternative>` — supporting evidence: `<...>`
3. `<less likely>` — supporting evidence: `<...>`

**Distinguishing tests**

- If (1): running `<X>` will show `<Y>`.
- If (2): running `<X>` will show `<Z>`.

**Chosen fix**

- Hypothesis: `<one of the above>`
- Change: `<file>` — `<one-sentence description>`
- Blast radius: `<callers grep, tests in scope>`

**Verification**

- Rerun failing test: `<result>`
- Regression scope (see regression-scope.md): `<result>`
- Adversarial re-check on the same code path: `<result>`

**Post-mortem note (optional)**

- Convention or invariant to remember for next time: `<...>`
