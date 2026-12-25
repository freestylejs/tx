import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/** License texts of inlined packages whose npm tarball ships none: `<package name>.txt`, copied from upstream. */
const SUPPLIED = fileURLToPath(new URL('./licenses', import.meta.url))

const LICENSE_FILE = /^(?:licen[cs]e|notice|copying)(?:\.(?:md|txt))?$/iu

interface Manifest {
    readonly name?: string
    readonly version?: string
    readonly license?: string
}

interface Inlined {
    readonly dir: string
    readonly manifest: Manifest
}

/** The package that owns a bundled module; `null` for the workspace's own modules and virtual ones. */
function packageOf(id: string): Inlined | null {
    const file = id.split('?')[0]!
    if (!path.isAbsolute(file) || !file.includes('/node_modules/')) return null
    let dir = path.dirname(file)
    while (dir !== path.dirname(dir)) {
        const manifestPath = path.join(dir, 'package.json')
        if (existsSync(manifestPath)) {
            const manifest = JSON.parse(
                readFileSync(manifestPath, 'utf8')
            ) as Manifest
            // A nested `package.json` may only set `type`: the package's own one names it.
            if (manifest.name && manifest.version) return { dir, manifest }
        }
        dir = path.dirname(dir)
    }
    return null
}

function licenseText({ dir, manifest }: Inlined): string {
    const shipped = readdirSync(dir)
        .filter((file) => LICENSE_FILE.test(file))
        .toSorted()
        .map((file) => readFileSync(path.join(dir, file), 'utf8').trim())
    if (shipped.length > 0) return shipped.join('\n\n')
    const supplied = path.join(SUPPLIED, `${manifest.name}.txt`)
    if (existsSync(supplied)) return readFileSync(supplied, 'utf8').trim()
    throw new Error(
        `${manifest.name}@${manifest.version} is inlined but ships no license: add its upstream text as packages/cli/licenses/${manifest.name}.txt`
    )
}

/**
 * Writes `THIRD_PARTY_NOTICES.txt` beside the bundle: the license of every third-party package inlined into it, which
 * those licenses require in every copy. The facade ships this file (`packages/core/tsdown.config.ts`).
 */
export function thirdPartyNotices() {
    return {
        name: 'third-party-notices',
        generateBundle(
            this: {
                emitFile(file: {
                    type: 'asset'
                    fileName: string
                    source: string
                }): unknown
            },
            _options: unknown,
            bundle: Readonly<Record<string, { moduleIds?: readonly string[] }>>
        ) {
            const sections = new Map<string, string>()
            for (const id of Object.values(bundle).flatMap(
                (output) => output.moduleIds ?? []
            )) {
                const owner = packageOf(id)
                if (owner === null) continue
                const { name, version, license } = owner.manifest
                const title = `${name}@${version} (${license})`
                if (!sections.has(title))
                    sections.set(title, licenseText(owner))
            }
            const rule = '-'.repeat(80)
            const body = [...sections]
                .toSorted(([left], [right]) => (left < right ? -1 : 1))
                .map(([title, text]) => `${rule}\n${title}\n${rule}\n\n${text}`)
            this.emitFile({
                type: 'asset',
                fileName: 'THIRD_PARTY_NOTICES.txt',
                source: `The tailwind-x command-line interface includes code from the packages below, under their licenses.\n\n${body.join('\n\n')}\n`,
            })
        },
    }
}
