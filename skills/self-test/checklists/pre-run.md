# Pre-run Checklist

Complete before the first `test_run`.

- [ ] Read the user's request. Restated it in your own words? Same meaning?
- [ ] Read the project manifests and ran `test_discover`. Read the response.
- [ ] Identified test framework(s) already in use. Not planning to introduce a new one.
- [ ] Read `.github/workflows/*.yml` (or equivalent CI config). Know which steps CI runs.
- [ ] Looked at existing tests near the code being changed. Following their pattern.
- [ ] Test contract written (or drafted mentally for trivial changes).
  - `objective` clear?
  - `invariants` testable?
  - `test_levels` chosen per `level-selection.md`?
  - `adversarial_cases` listed?
  - `evidence_required` listed?
- [ ] Sandbox created. `sandbox_id` retained.
- [ ] Dependencies (DB, Redis, Kafka) needed by tests are enumerated and `service_start` planned.
- [ ] Network policy default (`restricted`) is fine; no need to widen.
- [ ] No production credentials or hostnames present anywhere.
- [ ] Timeout budget considered — long-running tests will need explicit `timeout_seconds`.

If any box is unchecked, do that first. Don't hurry into the loop.
