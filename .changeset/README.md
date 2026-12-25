# Changesets

One Markdown file per release-relevant change of `@tailwind-x/core` or `@tailwind-x/runtime`: run `pnpm changeset` and
commit what it writes. The Release workflow turns the pending files into the version pull request
([releasing](../docs/contributing/releasing.md)). The other workspace packages are private and bundled into `@tailwind-x/core`: a user-visible
change of one is a changeset for `@tailwind-x/core`.
