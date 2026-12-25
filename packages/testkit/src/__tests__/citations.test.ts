/**
 * What package sources cite: `docs/contributing/architecture.md` (`architecture §7`, its invariants `I9`),
 * `docs/reference/keys-and-merging.md` (`keys-and-merging §4.3`), the other references and the guides. Never a working
 * plan, a checkpoint, a decision or review note, or a retired document. Every `docs/…` path and every `NAME.md` a source
 * names must exist, and so must every cited section. The frontend's fixture corpus (`.txt`) is data, not citations.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'

const here = path.dirname(fileURLToPath(import.meta.url))
const REPO = path.resolve(here, '../../../..')
const SELF = path.relative(REPO, fileURLToPath(import.meta.url))
const EXTENSIONS = [
    '.ts',
    '.tsx',
    '.mts',
    '.cts',
    '.js',
    '.mjs',
    '.cjs',
    '.json',
    '.css',
]

/** Documents that no longer exist, by the names sources used to cite them. */
const RETIRED = [
    'BUILD_SESSION',
    'EXTENSION_PORTS',
    'LINKED_PACKAGE_THEMES',
    'STYLEX_CORE',
    'DEV_LOOP_TOOLING',
    'STATIC_FOLDING',
    'TYPE_WEIGHT',
    'EVERY_CLASS',
    'MODULE_GRAPH_CSS',
    'TOKENLESS_ENTRIES',
    'MODULE_EXECUTION_AUTHORITY',
    'TX_V1',
    'AUTHORING_KEYS',
    'V1_FINALIZED_CONTRACT',
]

const BANNED = new RegExp(
    [
        String.raw`\bm\d+_plan\b`,
        String.raw`\bkm2\b`,
        String.raw`\bCP\d+\b`,
        String.raw`\.trace/`,
        String.raw`\bM\d+-[0-9a-z]+`,
        'docs/plans/',
        'docs/architecture/',
        // Private notes: who decided what, and when.
        String.raw`\b[Oo]wner decision\b`,
        String.raw`\bKST\b`,
        String.raw`\b[Jj](?:udge)? verdict\b`,
        String.raw`\b[Ss]pike [a-h]\b`,
        ...RETIRED.map((name) => String.raw`\b${name}\b`),
    ].join('|'),
    'u'
)

function sources(): string[] {
    const files: string[] = []
    for (const name of readdirSync(path.join(REPO, 'packages'))) {
        const src = path.join('packages', name, 'src')
        if (!existsSync(path.join(REPO, src))) continue
        for (const file of readdirSync(path.join(REPO, src), {
            recursive: true,
            encoding: 'utf8',
        })) {
            const relative = path.join(src, file)
            if (
                EXTENSIONS.includes(path.extname(file)) &&
                !relative.split(path.sep).includes('node_modules') &&
                relative !== SELF
            )
                files.push(relative)
        }
    }
    return files.sort()
}

/** Whether a document named `NAME.md` exists in the repository root or under `docs/`. */
function documentExists(name: string): boolean {
    if (existsSync(path.join(REPO, name))) return true
    return readdirSync(path.join(REPO, 'docs'), {
        recursive: true,
        encoding: 'utf8',
    }).some((file) => path.basename(file) === name)
}

/** The section numbers of a document's headings: `4.3` of `### 4.3 Narrowing`. */
function sectionsOf(document: string): Set<string> {
    const text = readFileSync(path.join(REPO, document), 'utf8')
    return new Set(
        [...text.matchAll(/^#+ (\d+(?:\.\d+)*)\.? /gmu)].map(
            (match) => match[1] ?? ''
        )
    )
}

/** The documents cited by section, by the name sources use. */
const NUMBERED: Readonly<Record<string, string>> = {
    architecture: 'docs/contributing/architecture.md',
    'keys-and-merging': 'docs/reference/keys-and-merging.md',
}

describe('package source citations', () => {
    const files = sources()

    test('the sources are read', () => {
        expect(files.length).toBeGreaterThan(500)
    })

    test('no plan, checkpoint, km2 or retired document; every cited document exists', () => {
        const found: string[] = []
        for (const file of files) {
            const lines = readFileSync(path.join(REPO, file), 'utf8').split(
                '\n'
            )
            lines.forEach((line, index) => {
                const where = `${file}:${index + 1}`
                const banned = BANNED.exec(line)
                if (banned) found.push(`${where}: ${banned[0]}`)
                for (const match of line.matchAll(/\bdocs\/[\w./-]+\.md\b/gu))
                    if (!existsSync(path.join(REPO, match[0])))
                        found.push(`${where}: ${match[0]} does not exist`)
                for (const match of line.matchAll(/\b[A-Z][A-Z0-9_]+\.md\b/gu))
                    if (!documentExists(match[0]))
                        found.push(`${where}: ${match[0]} does not exist`)
            })
        }
        expect(found).toEqual([])
    })

    test('every cited section of a numbered document exists', () => {
        const found: string[] = []
        for (const [name, document] of Object.entries(NUMBERED)) {
            const sections = sectionsOf(document)
            expect(sections.size).toBeGreaterThan(5)
            const cited = new RegExp(
                String.raw`\b${name} (§[\d.]+(?:, §[\d.]+)*)`,
                'gu'
            )
            for (const file of files)
                for (const [, list = ''] of readFileSync(
                    path.join(REPO, file),
                    'utf8'
                ).matchAll(cited))
                    for (const [, section = ''] of list.matchAll(
                        /§(\d+(?:\.\d+)*)/gu
                    ))
                        // `architecture §10.5` is item 5 of the list in §10.
                        if (
                            !sections.has(section) &&
                            !(
                                name === 'architecture' &&
                                /^10\.[1-8]$/u.test(section)
                            )
                        )
                            found.push(`${file}: ${name} §${section}`)
        }
        expect(found).toEqual([])
    })
})
