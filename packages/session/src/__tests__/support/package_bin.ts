import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

const require = createRequire(import.meta.url)

/**
 * The absolute path of the `bin` command `command` of the installed package `name`, found by Node's module resolution
 * from the session package. A test runs it with `process.execPath`, so it works under pnpm's isolated linker (CI,
 * Linux) as under a hoisted one, without assuming a repository-root `node_modules/.bin`.
 */
export function packageBin(name: string, command: string): string {
    let dir = path.dirname(require.resolve(name))
    for (;;) {
        const manifest = path.join(dir, 'package.json')
        if (fs.existsSync(manifest)) {
            const value: unknown = JSON.parse(fs.readFileSync(manifest, 'utf8'))
            if (isManifest(value) && value.name === name) {
                const bin = value.bin?.[command]
                if (bin === undefined)
                    throw new Error(`${name} has no bin named ${command}`)
                return path.resolve(dir, bin)
            }
        }
        const parent = path.dirname(dir)
        if (parent === dir) throw new Error(`${name} has no package.json`)
        dir = parent
    }
}

interface Manifest {
    readonly name: string
    readonly bin?: Readonly<Record<string, string>>
}

function isManifest(value: unknown): value is Manifest {
    if (typeof value !== 'object' || value === null) return false
    if (!('name' in value) || typeof value.name !== 'string') return false
    if (!('bin' in value)) return true
    const bin = value.bin
    return (
        typeof bin === 'object' &&
        bin !== null &&
        Object.values(bin).every((entry) => typeof entry === 'string')
    )
}
