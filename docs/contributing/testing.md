# Testing conventions

## Location and language

Tests belong to the package that owns the behavior, next to its sources:

```text
packages/<package>/src/__tests__/*.test.ts
packages/<package>/src/__tests__/support/*.ts     helpers of that package's tests
packages/<package>/src/__tests__/fixtures/**      recorded inputs, kept byte for byte
```

Tests are TypeScript. A test file that needs a real project builds it with `@tailwind-x/testkit` (private, never
published): `edgeProject(edge, files)` and `tempProject(files)` write a temporary project removed after the test,
`edgeProject` links an edge's `tailwindcss` and `@tailwindcss/oxide` (`packages/testkit/edges`), `linkPackage` links a
workspace package into it, `ChromiumWitness` measures computed styles in Chromium, `tailwindBuild` builds an entry with an
edge's own Tailwind (the control a rendering is compared with), and `libraryProject` is the confluence library for
package tests.

## Runner

Vitest is the only runner, and it runs from the repository root:

```bash
pnpm test                                        # every test: rarely what you want
npx vitest run packages/cli/src/__tests__/package_command.test.ts
npx vitest run packages/session                  # one package
```

Tests run on the sources through the `@tailwind-x/source` export condition (`vitest.config.ts`): no `dist` and no build
first. Only `verify:package` uses built tarballs.

## Tiers

A test's tier says what it needs and how long it may take. Run the files you need rather than the whole suite:

| Tier | What it uses | Budget | Name |
| --- | --- | --- | --- |
| core | recorded evidence, in process | ≤ 60 s | `*.test.ts` |
| types | tsgo and TypeScript 5.x against the real facade | 60–90 s | `*.test.ts` in typegen and the facade |
| live | edge installs (4.0.0 and 4.3.x always; 4.1.x and 4.2.x where the behavior differs) | 2–4 min | `*_live.test.ts` |
| browser | Chromium witnesses | 1–2 min | `*_live.test.ts` using `ChromiumWitness` |
| packed | the consumer matrix over the two tarballs | 10–20 min | `pnpm verify:package` |

A behavior that depends on Tailwind is tested on both edges. A rendering claim is proven in Chromium against a plain
Tailwind build of the same classes, not by comparing CSS text.

The browser tier and the packed consumers need a Chromium: Playwright's headless shell, installed once with
`pnpm --filter @tailwind-x/testkit exec playwright-core install --with-deps chromium-headless-shell` (the CI and
release workflows run it), or an executable named by `TX_CHROMIUM`. Without one, those suites fail with
`no Chromium found`.

## Guards

Two checks stand beside the tiers:

- **The class universe** (`.github/workflows/universe.yml`, `scripts/universe-canary.mjs`): the generated types offer
  exactly the classes and variants Tailwind accepts, on every published 4.x release. It runs daily, for changes that touch
  the evidence, and before a release, and it names each class that differs. Releases that passed are recorded in
  `packages/testkit/src/checked_tailwind.ts`.
- **The promise ledger** (`packages/testkit/src/obligations.ts`): each promise names the tests that prove it, and
  `pnpm test:obligations` checks a suite report against it. A test the ledger names that was deleted, renamed or skipped
  fails the run, so change the ledger in the same commit.

## Rendered documents

`docs/reference/diagnostics.md` is the rendered diagnostic catalogue and `docs/reference/cli.md` the rendered `tx`
program; tests compare both byte for byte. After changing a diagnostic or a command, run `pnpm docs:diagnostics` or
`pnpm docs:cli`.

## Priorities

Write the test that fails first, for the defect a user would meet: a realistic project on both edges, the diagnostic
code and its location, the bytes written or not written. Finite tests detect regressions; they are not proofs of
universal correctness.
