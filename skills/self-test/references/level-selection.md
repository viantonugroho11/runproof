# Level Selection

Pick the minimum sufficient set. Every extra level costs wall-clock and adds flake surface.

## Flowchart

```
Does the change touch UI or a real user journey?
├── YES → include e2e
│        (and unit + integration + api below)
└── NO  → skip e2e

Does the change cross a process boundary (HTTP, RPC, queue)?
├── YES → include api
│        (and unit + integration below)
└── NO  → skip api

Does the change touch DB, filesystem, or an external service?
├── YES → include integration
│        (and unit below)
└── NO  → skip integration

Is the code non-trivial (branches, edge cases, arithmetic)?
├── YES → include unit
└── NO  → static only is acceptable for truly trivial changes
```

Always include `static` (typecheck + lint) unless the language has none.

## Worked examples

| Change                                 | Levels                                                  |
| -------------------------------------- | ------------------------------------------------------- |
| Rename a local variable                | static                                                  |
| Add a log line                         | static                                                  |
| Fix off-by-one in `paginate()`         | static + unit                                           |
| New pure formatter `formatCurrency()`  | static + unit                                           |
| Add index to `orders.user_id`          | static + integration (migration up/down)                |
| Add repository method `findByUserId()` | static + unit + integration                             |
| Add `POST /orders` endpoint            | static + unit + integration + api                       |
| Add error toast in the UI              | static + unit + e2e (visual)                            |
| Refactor auth middleware               | static + unit + integration + api + e2e (login journey) |
| Change checkout success page copy      | static + e2e (assert_text)                              |
| Bump lodash minor                      | static + unit + full regression                         |

## Explicit exclusions

- **Do not** run e2e for pure logic changes just because it exists.
- **Do not** skip integration when a DB is touched, even if unit passes — schema drift is undetectable without it.
- **Do not** rely on api tests to substitute for e2e when the user-facing behavior depends on client-side rendering.
- **Do not** skip static — it's the cheapest, catches the most.

## When to add regression scope

If the change touches a module that other code imports, run the tests for the importers too (see [regression-scope.md](regression-scope.md)).
