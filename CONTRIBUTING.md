# Contributing

## Setup

```bash
pnpm install
pnpm build
node apps/cli/dist/index.js doctor
```

Optional prerequisites:

- Docker, plus `docker build -t runproof-sandbox:latest docker/sandbox`, for the docker runtime tests.
- `npx playwright install chromium` for browser e2e.
- Go 1.23+ for the Go sample.

## Before opening a PR

```bash
pnpm lint && pnpm format:check && pnpm typecheck
pnpm test && pnpm test:integration && pnpm test:e2e
```

CI runs the same commands plus coverage thresholds, the docker runtime suite, the GitHub Action self-test, and the MCP image smoke test.

- Tests that depend on Docker, Go or a browser skip locally when the tool is missing.
- In CI they fail instead, via `RUNPROOF_REQUIRE_DOCKER|GO|BROWSER=1`.

## Conventions

- **Tools.**
  - One file per tool in `apps/mcp-server/src/tools/`, each with a Zod input schema. Use `.describe()` on fields, because descriptions reach the agent through `tools/list`.
  - Register the tool in `src/tool-registry.ts` and export it from `src/index.ts`.
  - Document it in `docs/mcp-tools.md`.
- **Never trust tool input.**
  - Resolve paths with `resolveInWorkspace`.
  - Quote shell values with `shq`.
  - Check URLs with `evaluateHost` + `checkProductionUrl`.
  - Add a regression test for each of these.
- **Honest statuses.** Never map `not_run`, `blocked`, `unknown` or flaky results to `passed`.
- **Pure where possible.** Logic in `testing/` and `security/`, and argument builders like `buildRunArgs`, should be pure and unit-tested. Side effects stay in `execution/` and `runtime/`.
- Update `CHANGELOG.md` under an "Unreleased" heading.
- Commits follow Conventional Commits (`feat:`, `fix:`, `docs:`, `test:`, `chore:`).

## Releasing

1. Bump the version in `apps/mcp-server/src/version.ts`, `apps/cli/src/version.ts`, the root `package.json` and the `package.json` of every workspace package. Update the tag in the README's Action example.
2. Move "Unreleased" in `CHANGELOG.md` to the new version.
3. Tag `vX.Y.Z` and push. The Action is consumed by tag (`uses: viantonugroho11/runproof@vX.Y.Z`).
