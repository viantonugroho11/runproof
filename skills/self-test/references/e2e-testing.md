# E2E Testing

E2E is expensive; do not run it for pure-function changes. Do run it when the change touches a real user journey.

## Mandatory E2E triggers

- Login / signup / logout
- Password reset / MFA
- Checkout / payment
- Order creation
- Dashboard (any critical rendering path)
- Permission / role behavior
- Public-facing marketing → app transitions

## Choosing the runner: `browser_run` or the project's Playwright suite

Decide once per run, then say which one you used in the report. Never switch silently halfway.

| Situation                                                                                                                             | Use                                                                                                                                                                                        |
| ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| The project already has Playwright specs for this flow (`scripts/evidence scope` suggested a `*.spec.ts` with framework `playwright`) | **Project suite** via `test_run { type: "e2e", command: "pnpm playwright test <spec> --reporter=json", parser: "playwright" }`. Its fixtures, auth setup and stubs are the ones CI trusts. |
| No spec exists and you need to prove one journey                                                                                      | **`browser_run`** with the step DSL below                                                                                                                                                  |
| The app URL is not reachable from the sandbox (`egress_denied`, connection refused)                                                   | Fix reachability first: start the app with `program_run` in the same sandbox, or add the host to `allowHosts` **after asking**. Do not set `network: "open"` on your own.                  |
| Chromium is missing                                                                                                                   | `browser_install`. On the process runtime this installs on the host. If install is not possible, the level is `NOT_RUN`.                                                                   |
| The flow needs live SSO / a real IdP                                                                                                  | Out of scope unless the user asks. Mark the AC `manual` with the reason.                                                                                                                   |

Before starting the app for E2E, write down and report:

- **Port and base URL** you used (e.g. `http://localhost:3105`). Pick the port the project's dev/e2e config uses, not a random one.
- **Stubbed services** (feature flags such as Unleash, payment, email): what was stubbed and how (env var, mock server, fixture). A flow verified against a stub is verified _against the stub_; say so.
- **Runner**: `browser_run` (sandbox) or project Playwright (`test_run`), and whether the browser ran on the host or inside the docker runtime.

## Playwright via `browser_run`

Use the step DSL — one call per journey. Always finish with an `assert_visible` or `assert_url` step; a green run that only navigated proves nothing.

```json
{
  "sandbox_id": "...",
  "base_url": "http://localhost:3000",
  "steps": [
    { "action": "goto", "url": "/login" },
    { "action": "fill", "selector": "#email", "value": "test@example.com" },
    { "action": "fill", "selector": "#password", "value": "pw" },
    { "action": "click", "selector": "button[type=submit]" },
    { "action": "assert_visible", "selector": "[data-testid=dashboard]" }
  ],
  "trace": true
}
```

## Failure evidence

On failure, `browser_run` returns:

- screenshot (`failure-step-N.png`)
- last URL
- console messages
- network errors
- trace zip (when `trace: true`)

Read them before proposing a fix.

## Not run

If Playwright isn't installed or the browser bundle is missing, the tool returns `status: "not_run"` with a reason. Do NOT claim E2E passed. Set the level to `NOT_RUN` in the final report and the overall status to `PARTIALLY_VERIFIED`.
