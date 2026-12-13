# Database Testing

The MCP `db_query` primitive (planned, see docs/roadmap.md) is preferred. Until it lands, use `command_run` with `psql` / `sqlite3` / `mysql -e` inside the sandbox.

## Setup

- Always target a test DB. Its name MUST end with `_test` or `_ci`.
- The `checkProductionUrl` guard rejects hostnames matching `/prod/i`; do not disable it.
- Start the DB via `service_start` with a compose file so it's disposable.

## Patterns

### Seed then act

```
command_run { command: "psql $TEST_DB -f seeds/orders.sql" }
http_request { method: "POST", url: ".../orders", body: {...} }
command_run { command: "psql $TEST_DB -c 'select count(*) from orders'" }
scripts/evidence assert { kind: \"stdout_contains", actual: <stdout>, expected: "(1 row)" }
```

### Transactional rollback per test

For frameworks that support it (Vitest with per-test transactions, pytest fixtures), each test runs in a transaction that rolls back at the end. Prefer this to `TRUNCATE` between tests.

### Migration round-trip

```
command_run { command: "pnpm migrate up" }
command_run { command: "pnpm migrate down" }
command_run { command: "pnpm migrate up" }
# schema at the end must equal schema after the first up
```

## Anti-patterns

- Using the dev DB. State leaks between runs and between contributors.
- `DROP DATABASE` without a `WHERE database_name LIKE '%_test'` guard.
- Testing against a snapshotted production dump — always risk of PII leak and stale data.
- Relying on autoincrement IDs in assertions — pin by natural key or by returning the ID.
- Assuming ordering without `ORDER BY`.

## Failure evidence

When a DB assertion fails, capture:

- The failing SQL, verbatim.
- The row count expected vs actual.
- The relevant slice of the table (`SELECT * FROM orders WHERE ... LIMIT 5`).
- The migration state (`\dt`, `SHOW TABLES`, `SELECT * FROM schema_migrations`).

## Cleanup

The sandbox tears everything down, but if you're using an external test DB, DROP the created tables in a teardown step. Don't leave state that will bite the next run.
