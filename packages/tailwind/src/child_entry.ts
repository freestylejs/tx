/**
 * The user-code host's entry file: `child/main.ts` next to this module in source (run with Node's type stripping),
 * `child/main.js` next to the bundle in `dist`.
 */
import { fileURLToPath } from 'node:url'

export function defaultChildEntry(): string {
    const source = import.meta.url.endsWith('.ts')
    return fileURLToPath(
        new URL(source ? './child/main.ts' : './child/main.js', import.meta.url)
    )
}
