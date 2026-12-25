// `freestyle-sync-toolchain` without `@changesets/cli`: the release workflow runs the split `changesets/action@v2` jobs,
// which need Changesets v3, while the shared toolchain still pins v2. Once `@freestylejs/config` ships v3, delete this
// file and call `freestyle-sync-toolchain` from `sync:check` and `sync:toolchain` again.
//   node scripts/sync-toolchain.mjs --check | --write
import { toolchainPackages } from '@freestylejs/config/toolchain'

delete toolchainPackages['@changesets/cli']
await import(
    new URL('cli.mjs', import.meta.resolve('@freestylejs/config/toolchain'))
        .href
)
