# Security Testing

For any change touching auth, authorization, input handling, or secrets, run these checks. Findings are `TestResult` entries with `type: "api"` or `type: "e2e"`.

## Authentication

- Missing token → 401.
- Invalid token → 401.
- Expired token → 401.
- Token for a different user → 403 or filtered result set (never leak).
- Token for a revoked user → 401 within one refresh cycle.

## Authorization / IDOR

For every resource endpoint (`GET /orders/:id`, `PATCH /orders/:id`):

- User A cannot read/write User B's resources.
- Admin cannot escalate silently (audit log the action).
- URL parameter tampering (`/orders/1` when the token is for User B) → 403 or 404.

## Injection

- SQL: `' OR '1'='1`, `1; DROP TABLE orders;--` — should be parameterized, never reach the DB planner.
- NoSQL: `{ "$ne": null }` payloads.
- Command: `; cat /etc/passwd` in any field that reaches a shell.
- Path: `../../etc/passwd` in filename params.
- LDAP / XPath if applicable.
- Log injection: newlines and control chars in fields that get logged verbatim.

## XSS (if UI)

- `<script>alert(1)</script>` in every text field.
- SVG payloads in image URLs.
- JS URIs in `href`.
- Verify Content-Security-Policy header.

## CSRF

- State-changing endpoints require CSRF token / SameSite cookie / origin check.
- OPTIONS pre-flight returns the correct CORS response.

## Secrets

- No secret appears in stdout, logs, or artifacts.
- `.env` never committed (grep the diff before commit).
- Test credentials clearly labeled (`test_...`).

## Rate limiting

- After N rapid requests, response is 429.
- 429 has `Retry-After`.
- Rate limit is per-user, not global (otherwise trivially abusable).

## Session

- Cookies: `HttpOnly`, `Secure`, `SameSite=Lax` or `Strict`.
- Session invalidated on logout.
- Password change forces re-auth on other sessions.

## Adversarial via `http_request`

```
http_request { ..., headers: { Authorization: "Bearer <bogus>" } }
scripts/evidence assert       { kind: \"http_status", actual: <status>, expected: 401 }
```

```
http_request { ..., url: "http://localhost:3000/orders/<other-user-id>" }
scripts/evidence assert       { kind: \"http_status", actual: <status>, expected: 403 }
```

## Reporting

Security findings are their own line in the report:

```
Security      PASS 8/8
              or
Security      FAIL 6/8 — IDOR: user A read user B order at [src/orders.ts:88](...)
```

If security tests were skipped, mark `NOT_RUN` and say why. Never quietly omit.
