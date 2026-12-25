# Contributing

Thank you for helping. Bug reports and ideas go to the
[issue tracker](https://github.com/freestylejs/tx/issues); for a larger change, open an issue first so we can agree on the
direction. Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md). Report vulnerabilities privately, as
[`SECURITY.md`](SECURITY.md) says.

## Set up

You need Node.js `^22.18.0`, `^24.11.0` or `>=26.0.0` and pnpm `10.20.0` (the `packageManager` of `package.json`).

```bash
pnpm install
pnpm build
```

The [architecture](docs/contributing/architecture.md) describes the packages and how a build runs.

## Check a change

```bash
pnpm ts:typecheck
pnpm check                      # lint and format
npx vitest run packages/<name>  # the tests of the package you changed
```

`pnpm test` runs the whole suite and takes a long time; CI runs it for every pull request, and
`pnpm verify:package`, which installs the packed packages in fresh npm, pnpm and Bun projects. The
[testing conventions](docs/contributing/testing.md) say where a test goes and what it needs.

## Rules

1. Tailwind is the only source of Tailwind facts. TX derives classes, keys and order from the user's installed Tailwind,
   never from a built-in table.
2. Never add a fallback that silently emits, drops or reinterprets an invalid style, token, class or package. Fail with a
   TX diagnostic that names the fix.
3. Declare every package dependency; workspace packages use `workspace:*`.
4. Put tests next to the code they test, in `src/__tests__/`. A bug fix comes with a test that fails without it.
5. Change the documentation in the same pull request as the behavior it describes. `docs/reference/diagnostics.md` and
   `docs/reference/cli.md` are generated: run `pnpm docs:diagnostics` or `pnpm docs:cli`.

## Changesets

A change that users of `@tailwind-x/core` or `@tailwind-x/runtime` will notice needs a changeset: run `pnpm changeset`,
choose the package and the bump, and commit the file it writes. The other packages are bundled into `@tailwind-x/core`,
so their user-visible changes are changesets for it. [Releasing](docs/contributing/releasing.md) explains what happens
next.

## Commit messages

Use `type(scope): summary` with a concise subject. Common types are `feat`, `fix`, `docs`, `test`, `refactor` and
`chore`. Mark an incompatible change with `!` or a `BREAKING CHANGE:` footer.

## Examples and playground

The apps in [`examples/`](examples/) use only the two published packages. After the first `pnpm build`, run
`pnpm install` once more so they get the `tx` command, then `pnpm --filter @tx-examples/<name> dev`. To check them against
the packed packages:

```bash
pnpm build
node scripts/verify-package.mjs pnpm --cases=examples   # also npm and bun
```

The [playground](app/playground/README.md) (`pnpm playground`) builds a small project in the browser on any Tailwind 4
release, which helps to reproduce a bug.
