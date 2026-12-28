# Releasing Tailwind-X

The release set is the two public packages, `@tailwind-x/core` and `@tailwind-x/runtime`, always at the same version.
Every other workspace is private; the internal packages are bundled into `@tailwind-x/core`.

## How a release happens

1. A pull request with a user-visible change carries a changeset (`pnpm changeset`).
2. On `main`, the [Release workflow](../../.github/workflows/release.yml) opens or updates the pull request
   `chore(release): version packages`: the next versions and the changelogs.
3. When the release is ready, a maintainer selects **Approve workflows to run** in that pull request. Its CI waits for
   this [because a workflow opened it](https://docs.github.com/en/actions/concepts/security/github_token), and `main`
   requires the CI to pass. Approving only runs the checks. Each later change on `main` updates the pull request, and
   its CI needs approving again.
4. Merging that pull request is the release. The same workflow runs CI and the class universe on the merged commit,
   packs the tarballs, publishes them, and creates the tags and GitHub releases.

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

## Settings the release depends on

GitHub, `freestylejs/tx`:

- The repository is public: provenance needs it, and so do the documentation links on the npm pages.
- Actions > General: GitHub Actions may create and approve pull requests. The organization has to allow it first.
- Environments: `npm` accepts deployments only from the branch `main`.
- Rules: `main` requires the check `CI`, so a change reaches it through a pull request.
- Code security: private vulnerability reporting is on; `SECURITY.md` links to it.

npm, for each of the two packages:

- Trusted publisher: the repository `freestylejs/tx`, the workflow `release.yml` and the environment `npm`, allowed to
  publish. Renaming any of them stops releases until the package's settings on npmjs.com name the new one.
- Publishing access: require two-factor authentication and disallow tokens; the workflow uses none.

npm trusts a workflow only for a package that exists. A new public package therefore needs a first version published by an
owner of the npm organization `tailwind-x`, then its trusted publisher (`npm trust github`), before this workflow can
release it. The empty `0.0.0` versions of the current packages were that step.

## Checking a release candidate locally

```bash
pnpm build && pnpm ts:typecheck && pnpm check
pnpm check:package    # publint and Are The Types Wrong over both packages
pnpm check:audit      # advisories in what a user installs
pnpm verify:package   # both tarballs in fresh npm, pnpm and Bun projects
```

The test tiers are in [testing conventions](testing.md).
