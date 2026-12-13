# Memory Hooks — What to Persist After a Run

Some knowledge earned during a run is worth keeping across sessions. Most is not.

## Save (as agent memory)

- **Feedback / preference.** "This repo insists on integration tests hitting a real DB, not a mock — historical incident."
- **Non-obvious convention.** "Migrations here are named `<timestamp>_<slug>.sql`, not `<timestamp>-<slug>.js`."
- **Repeated escalation trigger.** "Running e2e in this project requires `PLAYWRIGHT_BROWSERS_PATH=~/.cache/playwright` — otherwise install fails."
- **Reference to external doc.** "Load test dashboards live at grafana.internal/d/api-latency."

Structure the entry:

- Lead with the rule/fact.
- Add a `Why:` line — the reason (past incident, strong preference).
- Add a `How to apply:` line — when this kicks in.

## Do not save

- **Code patterns.** They're in the code.
- **File paths / structure.** Derived by exploration.
- **This run's failures.** They're in git history / PR description.
- **Temporary state.** In-flight branch, current TODO.

## Convert relative dates

If the user says "we froze mid-Feb", save the absolute date. Relative dates rot in memory faster than facts.

## Explicit user asks

If the user says "remember X", save X, even if you'd normally skip. If they say "forget X", find and remove it.

## Post-run habit

After a green run, ask yourself:

- Did the run reveal a hidden constraint the next agent should know? Save it.
- Did the run confirm a non-obvious approach worked? Save it.
- Nothing surprising? Save nothing.

Bias to skip. Memory bloat is worse than memory gaps.
