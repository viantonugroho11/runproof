# Chaos / Fault-Injection Testing

Break a dependency on purpose and check the system degrades the way the spec says. Scope here is sandbox-level fault injection against a single change — not production game days.

## When to use

- Change adds or modifies a call to an external dependency (DB, cache, queue, HTTP API).
- Change touches retries, timeouts, circuit breakers, fallbacks, or background jobs.
- Ticket AC mentions "if X is down", "graceful", "retry", "resilient".

## Write the expected behavior first

For each fault, state the oracle before injecting it. No oracle = no test.

| Fault                            | Typical expected behavior                                           |
| -------------------------------- | ------------------------------------------------------------------- |
| Dependency down (stop service)   | Typed error / 503, no 500 with stack trace, no hang                 |
| Dependency slow (latency)        | Request fails at configured timeout, not at client timeout          |
| Dependency flapping              | Retries with backoff, bounded count, no retry storm                 |
| Dependency returns 5xx / garbage | Circuit opens or fallback used; error logged once                   |
| Recovery                         | After dependency returns, next request succeeds without app restart |
| App restart mid-op               | No partial write; job resumes or is safely re-run (idempotent)      |
| Disk full / read-only FS         | Clear error, no corrupted file                                      |
| Clock skew                       | Token / TTL logic doesn't accept expired or reject valid            |

## Injecting faults in the sandbox

Prefer the cheapest mechanism that produces the fault:

1. **Stop a service** — `service_stop { sandbox_id, name: "redis" }`, then `service_start` to test recovery.
2. **Latency / drop** — Toxiproxy between app and dependency (`toxiproxy-cli toxic add -t latency -a latency=3000 redis`), or `tc qdisc add dev eth0 root netem delay 3000ms loss 20%` if the sandbox allows `NET_ADMIN`.
3. **Bad responses** — point the dependency URL at a stub (WireMock, `http-server` returning 500 / malformed JSON).
4. **Kill the app** — `program_stop` mid-request, then `program_run` again.
5. **Clock** — `faketime` / `libfaketime`, or the framework's injectable clock.

If none of these is available in the sandbox, the case is BLOCKED — see [tool-not-available.md](tool-not-available.md). Do not simulate the fault by editing application code.

## Procedure per fault

1. Baseline: happy path passes.
2. Inject fault.
3. Exercise the flow (`http_request` / `test_run`).
4. Assert the oracle: status, latency bound, logs (`service_logs`), data state.
5. Remove fault; assert recovery.
6. Capture logs from app and dependency as evidence.

Always restore the fault in a cleanup step (`on_error: continue`) so later steps don't run against a broken sandbox.

## Reporting

One `TestResult` per fault × flow. Report measured values (time-to-fail, retry count, time-to-recover), not just PASS. See [`workflows/chaos.yaml`](../workflows/chaos.yaml).
