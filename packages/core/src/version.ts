import { createRequire } from 'node:module'

/** The installed tailwind-x version, read from this package's own manifest (`src/` and `dist/` sit beside it). */
export const TX_VERSION: string = (
    createRequire(import.meta.url)('../package.json') as {
        readonly version: string
    }
).version
