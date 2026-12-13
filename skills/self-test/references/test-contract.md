# Writing a Test Contract

A contract is a short, machine-readable declaration of what "done" means for this change. It anchors the test plan and stops the agent drifting mid-run.

## When to write one

- Any change touching more than one file or module.
- Any change that adds or modifies an HTTP endpoint, DB schema, background job, or user journey.
- Any bugfix — the contract captures the invariant that was broken.

Skip for trivial fixes (typo, one-line log message, comment).

## Structure

```yaml
name: <feature-slug>
objective:
  - <one plain sentence — what the user gets>
invariants:
  - <property that must always hold, testable>
constraints:
  - <what the tests must NOT do — hit prod, use real creds, mutate shared state>
test_levels:
  - unit
  - integration
  - api
  - e2e
adversarial_cases:
  - <input class to attack>
evidence_required:
  - <exact evidence signals that must appear in the report>
```

## Examples by feature-kind

### Helper / pure function

```yaml
name: normalize-phone
objective:
  - normalize any phone string into E.164
invariants:
  - idempotent: normalize(normalize(x)) == normalize(x)
  - never throws on empty string; returns null
test_levels: [unit]
adversarial_cases: [empty, null, unicode digits, leading zeros, +country prefix, extension "x123"]
evidence_required: [exit_code, stdout_contains "42/42 passed"]
```

### HTTP endpoint

```yaml
name: post-orders
objective:
  - authenticated user can create an order
invariants:
  - 201 on valid input; 400 on invalid amount; 401 without token
  - order row exists in DB after 201
constraints:
  - no real payment provider
  - test DB only (database name must end with _test)
test_levels: [unit, integration, api]
adversarial_cases: [amount=0, amount=-1, amount="10", missing product_id, invalid uuid, duplicate idempotency key]
evidence_required: [http_status 201, json_path $.order.id set, db_query rowCount 1]
```

### DB migration

```yaml
name: add-orders-status-column
objective:
  - orders table has status column, default 'pending', existing rows backfilled
invariants:
  - up + down + up produces same schema as up
  - existing rows have status='pending' after migration
test_levels: [unit, integration]
adversarial_cases: [empty table, table with 100k rows, concurrent write during migration]
evidence_required: [migration exit_code 0, db_query on information_schema, row count preserved]
```

### UI flow (login → dashboard)

```yaml
name: login-happy-path
objective:
  - registered user reaches dashboard after login
invariants:
  - dashboard visible within 3s
  - session cookie set with Secure + HttpOnly
test_levels: [unit, integration, api, e2e]
adversarial_cases: [wrong password, empty fields, expired session, direct /dashboard access without login]
evidence_required: [browser assert_visible [data-testid=dashboard], screenshot, cookie flags]
```

### Bugfix

```yaml
name: fix-order-amount-negative-accepted
objective:
  - negative amount is rejected (currently accepted — bug)
invariants:
  - amount <= 0 returns 400 with error=amount_must_be_positive
test_levels: [unit, api]
regression_test_must_exist: true # explicit — a failing-first test that proves the bug
evidence_required: [failing test exists before fix, passes after fix, no other tests regressed]
```

## Contract as the stop rule

If the run satisfies every `invariant` and produced every `evidence_required` entry — stop. Don't invent more tests. If it does not — don't declare done, even if some other tests happen to pass.
