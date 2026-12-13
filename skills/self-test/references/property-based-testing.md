# Property-Based (Random) Testing

Hand-picked edge cases only cover what you thought of. Property tests generate hundreds of random inputs, check an invariant on each, and shrink any failure to the smallest input that still breaks.

## When to use

- Pure functions with a wide input space: parsers, serializers, validators, money / date math, sorting, diffing.
- Code with a clear invariant you can state in one sentence.
- A bug fix whose root cause was "didn't think of that input".

Skip it for glue code, UI layout, and anything whose only oracle is "matches a snapshot".

## Pick a property, not an example

| Pattern     | Property                                                              |
| ----------- | --------------------------------------------------------------------- |
| Round-trip  | `decode(encode(x)) == x`                                              |
| Invariant   | `sort(xs).length == xs.length`, output always sorted                  |
| Idempotence | `f(f(x)) == f(x)` (normalize, dedupe, migrate)                        |
| Oracle      | `fast(x) == slowButObviouslyCorrect(x)`                               |
| Metamorphic | `search(q + " ") == search(q)`; `total(items) == sum(total([i]))`     |
| No crash    | any input either returns or throws a _typed_ error, never 500 / panic |

## Libraries

| Language      | Library                               | Seed flag                         |
| ------------- | ------------------------------------- | --------------------------------- |
| TS / JS       | `fast-check`                          | `fc.assert(prop, { seed, path })` |
| Python        | `hypothesis`                          | `--hypothesis-seed=<n>`           |
| Go            | `testing/quick`, `pgregory.net/rapid` | `-rapid.seed=<n>`                 |
| Java / Kotlin | `jqwik`, `kotest-property`            | `@Property(seed = "<n>")`         |
| Rust          | `proptest`                            | `PROPTEST_RNG_SEED`               |

Use whichever the project already has. Adding a new dev dependency is a scope change — ask first (see [scope-discipline.md](scope-discipline.md)).

## Running

```
test_run {
  sandbox_id: <sb>, type: "unit",
  command: "pnpm vitest run src/money.property.test.ts",
  parser: "junit"
}
```

- Default 100 runs per property. Raise to 1000+ only for cheap pure functions.
- Keep total wall time under the normal unit budget; property tests that take minutes belong in a nightly job.

## Seeds and reproducibility (mandatory)

- Every failing run MUST record the seed and the shrunk counterexample in evidence. Without a seed the failure is unreproducible and gets misfiled as a flake ([nondeterminism.md](nondeterminism.md)).
- After fixing, add the shrunk counterexample as a normal example test. The property keeps exploring; the example guards the regression forever.
- A property that passes once is not proof. Report `runs` and `seed` alongside PASS.

## Reporting

One `TestResult` per property. Name it after the property (`money: add is commutative`), not the file. On FAIL include: seed, runs until failure, shrunk input, actual vs expected.
