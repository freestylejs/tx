# Releasing Tailwind-X

The release set is the two public packages, `@tailwind-x/core` and `@tailwind-x/runtime`, always at the same version.
Every other workspace is private; the internal packages are bundled into `@tailwind-x/core`.

## How a release happens

1. A pull request with a user-visible change carries a changeset (`pnpm changeset`).
2. On `main`, the [Release workflow](../../.github/workflows/release.yml) opens or updates the pull request
   `chore(release): version packages`: the next versions and the changelogs.
3. Merging that pull request is the release. The same workflow runs CI and the class universe on the merged commit, packs
   the tarballs, publishes them, and creates the tags and GitHub releases.

A push without pending changesets publishes only versions the registry does not have, so a failed release is finished by
running the workflow again.

| Job | What it may do |
| --- | --- |
| `ci`, `universe` | read the repository; both must pass before `pack` |
| `version` | write the version branch and its pull request |
| `pack` | build and pack, without a cache and without credentials |
| `publish` | publish the packed tarballs with an OIDC identity, tag, create the GitHub releases |

There is no npm token. npm trusts the `publish` job of `release.yml` in the GitHub environment `npm`
([trusted publishing](https://docs.npmjs.com/trusted-publishers)) and, for a public repository, attaches provenance. Add
required reviewers to that environment to approve each release by hand.

GitHub does not run workflows for a pull request that a workflow opened. Close and reopen the version pull request to run
its CI.

## Setting up, once

1. Make the repository public. Provenance needs it, and so do the documentation links on the npm pages.
2. In the GitHub settings:
   - Actions > General: allow GitHub Actions to create and approve pull requests.
   - Environments: create `npm`, limited to the branch `main`.
   - Rules: require the check `CI` on `main`.
   - Code security: turn on private vulnerability reporting, which `SECURITY.md` links to.
3. With two-factor authentication on, sign in with `npm login` as an owner of the npm organization `tailwind-x`, then run
   `node scripts/bootstrap-npm.mjs --apply` (without `--apply` it prints its commands). npm trusts a workflow only for a
   package that exists, so it publishes an empty `0.0.0` of each package first and then adds the trusted publisher.
4. Push `main` within 2 days: npm drops a trusted publisher that has not published by then. The workflow publishes `1.0.0`.
5. Then, for both packages:
   - `npm deprecate <package>@0.0.0 "Placeholder: install the latest version"`;
   - on npmjs.com, Settings > Publishing access: require two-factor authentication and disallow tokens.
6. Delete `scripts/bootstrap-npm.mjs`.

## Checking a release candidate locally

```bash
pnpm build && pnpm ts:typecheck && pnpm check
pnpm check:package    # publint and Are The Types Wrong over both packages
pnpm check:audit      # advisories in what a user installs
pnpm verify:package   # both tarballs in fresh npm, pnpm and Bun projects
```

The test tiers are in [testing conventions](testing.md).
