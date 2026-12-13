# Browser Debugging

`browser_run` returns screenshots, console messages, network errors, and (optionally) a trace zip. Read them in that order.

## Selector strategy

Preference order (most stable to least):

1. `data-testid` attributes — add them if missing; they're the point.
2. Semantic role (`getByRole("button", { name: "Sign in" })` if the code uses `@playwright/test`).
3. Text (`getByText`), for prose that rarely changes.
4. Class / structure selectors — last resort; brittle.

Never use auto-generated CSS module hashes (`.button_a3f4b`), they change every build.

## Waiting

- Do NOT `sleep`. Ever.
- `wait_for` with a selector waits for the DOM node.
- `assert_visible` waits for visibility, not just presence.
- Prefer `assert_text` over reading the DOM out-of-band and stringifying — the wait is built in.

## Common failure modes

| Symptom in screenshot                | Likely cause                                           |
| ------------------------------------ | ------------------------------------------------------ |
| Blank page, spinner                  | app crashed on load; check console + network           |
| Login form still visible after click | selector matched a hidden node; use `data-testid`      |
| "Element not found"                  | route change was slow; add `wait_for`                  |
| Timeout on `waitForSelector`         | selector wrong OR element hidden by CSS                |
| Screenshot fine, but assertion fails | text differs by whitespace/case; use `getByText` regex |

## Console messages

Filter to `error` and `warning` first. A JS error at load time is almost always the root cause.

## Network errors

`network_errors` in the response lists failed requests. A 500 on `/api/user` explains why the dashboard is blank far better than the DOM.

## Trace zip

When `trace: true`, on failure a trace zip is written to `artifacts/<sb>/trace-*.zip`. Open with:

```
npx playwright show-trace artifacts/sb_xxx/trace-*.zip
```

The trace shows every action, every network call, and DOM snapshots at each step. Slow but decisive.

## When a screenshot lies

The screenshot is taken at a moment in time. If the app has async loading, a "correct" screenshot may show a stale state. Prefer assertions over screenshot inspection for correctness; use screenshots for evidence and layout regressions.
