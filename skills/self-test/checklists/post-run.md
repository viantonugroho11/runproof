# Post-run Checklist

Complete before telling the user "done".

- [ ] `scripts/evidence report` run with every `TestResult` produced.
- [ ] `report.status` is `passed` or `partially_verified`. If `failed`, do not close out — iterate.
- [ ] Every `invariant` in the contract has at least one asserting test in the run.
- [ ] Every `adversarial_case` in the contract was executed (pass or expected reject).
- [ ] Every `evidence_required` entry appears in `report.evidence` or `report.artifacts`.
- [ ] Regression scope run per `regression-scope.md`. Green.
- [ ] No test in the run is `UNKNOWN`. No level is silently `NOT_RUN`.
- [ ] Artifacts (screenshots, traces, coverage reports) listed in the report.
- [ ] Out-of-scope findings noted in `report.notes` (not silently fixed).
- [ ] Final message follows `templates/report.md` and `references/output-style.md`.
- [ ] File references formatted as `[path](path:line)` markdown links.
- [ ] Nothing claimed as PASS that didn't produce an executed passing result.
- [ ] Sandbox destroyed AFTER `timeline_get` and the report were done (artifact paths still valid).
- [ ] Memory hooks: anything worth persisting saved per `memory-hooks.md`.

If any box is unchecked, resolve before responding to the user.
