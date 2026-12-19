# scripts

The MCP server **executes** and returns raw evidence. These scripts **interpret** it.
They never run the code under test, open a network connection or touch a sandbox,
so the same evidence always gives the same result.

```sh
scripts/evidence <command> [--in <file>] [options]   # input: --in file or stdin; output: JSON on stdout
```

Exit codes: `0` ok, `1` the verdict failed (`report`, `assert`), `2` bad input (message on stderr).

| Command                                                       | Input                                                                                           | Output                                      | Replaces MCP tool                        |
| ------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------- | ---------------------------------------- |
| `extract-ac [--format markdown\|storage\|adf] [--start-id N]` | ticket / PRD text                                                                               | `{ items, unparsed_sections, notes }`       | `ac_extract`                             |
| `detect-ticket`                                               | `{ texts: [{ kind, text }], project_keys? }`; kind: `hint`, `branch`, `commit`, `commits`, `pr` | `{ key, confidence, candidates, question }` | `ticket_detect` (ranking)                |
| `scope`                                                       | `{ changed: [path], tests: [path], keywords?, ticket_key? }`                                    | `{ suggested: [{ path, reasons }] }`        | `scope_from_changes` (matching)          |
| `parse-results --parser <name> [--type <level>]`              | raw test runner output                                                                          | `{ cases }`                                 | parsing inside `test_run`                |
| `assert`                                                      | an assertion, or an array of them                                                               | `{ passed, results }`                       | `assert` (all kinds except `snapshot_*`) |
| `report [--strict]`                                           | `{ results, ac?, ticket?, evidence?, coverage?, notes?, timeline? }`                            | final report                                | `report`                                 |
| `report-diff`                                                 | `{ base, head }` (two reports)                                                                  | diff with `has_regressions`                 | `report_diff`                            |
| `flip`                                                        | `{ base, head }` (test results, or `{ results }`) from runs of the same new tests on base and HEAD | `{ cases, summary, verdict }`               | none (new)                               |
| `baseline-key --ticket <KEY> [--branch <name>]`               | —                                                                                               | `{ key }`                                   | key naming of `.sandbox/history/` files  |

Collect the raw inputs with executor tools. For example, run `command_run` with
`git diff --name-status <base>...HEAD` to get the changed files, and with `git branch --show-current`
and `git log -n 20 --format=%s%n%b` to get the ticket texts.

Resolution order: `runproof` on `PATH`, then `apps/cli/dist/index.js` in the checkout the skill
was installed from.
