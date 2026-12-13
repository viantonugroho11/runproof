# Fuzz Testing

Throw large volumes of malformed or random input at an entry point and watch for crashes, hangs, 5xx, and leaks. Unlike property tests, the oracle is weak ("doesn't blow up") but the input space is huge.

## When to use

- Parsers of untrusted input: file uploads, JSON / XML / CSV, query strings, protocol handlers.
- Public HTTP APIs, especially new or changed endpoints.
- Anything a security review flagged as input-handling risk.

## API fuzzing (schema-driven)

If the service has an OpenAPI / GraphQL schema, generate requests from it:

```
command_run {
  sandbox_id: <sb>,
  command: "schemathesis run http://localhost:3000/openapi.json --checks all --hypothesis-seed=<seed> --max-examples 200 --junit-xml fuzz.xml",
  timeout_seconds: 600
}
```

Alternatives: RESTler (stateful sequences), `st` for GraphQL, ZAP active scan for web. Target localhost only — the prod-host guard applies ([SKILL.md](../SKILL.md) rule 3).

Checks that count as FAIL:

- Any 5xx.
- Response not matching the documented schema.
- Status code not in the documented set (e.g. 200 on invalid body).
- Request hanging past timeout.

## Code-level fuzzing

| Language | Tool                                                                                 |
| -------- | ------------------------------------------------------------------------------------ |
| Go       | native `go test -fuzz=FuzzX -fuzztime=60s`                                           |
| Rust     | `cargo fuzz`                                                                         |
| C / C++  | libFuzzer, AFL++                                                                     |
| Python   | `atheris`                                                                            |
| JS / TS  | `jazzer.js`, or fast-check with `fc.string()` / `fc.uint8Array()` feeding the parser |

Time-box every run (`-fuzztime`, `--max-examples`, `timeout_seconds`). Fuzzers run forever by default.

## Evidence

- Save the crashing input (corpus file / request) and the seed.
- Promote each crasher into a regular regression test after the fix; commit it to the corpus directory if the project keeps one.
- Report coverage or example count reached, so "PASS" means "N inputs, no crash" rather than "ran briefly".

## Reporting

One `TestResult` per fuzz target. A time-boxed run with no findings is PASS with the budget stated; a run killed by the sandbox before the budget ended is BLOCKED, not PASS.
