/**
 * The keys reference (`docs/reference/keys.md`) says what the installed Tailwind decides, on every installed edge (the
 * oldest, the newest, and a 4.1 and a 4.2 release, so a "(4.N+)" mark is checked): every row of a `| Class | Key |`
 * table and every `key: "class"` (or `key: ["class", …]`) span of the page is checked against the key the real host
 * gives the class, under an entry that defines the page's own `@theme` examples; each key the page says no class is
 * under has none in the catalogue; and each row of the `@theme` namespace table lists exactly the keys the namespace
 * feeds: one token per namespace, each class of every root that takes the namespace written with it, and the keys the
 * host gives those classes.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { type FactAnswer, isKeyName } from '@tailwind-x/model'
import { afterAll, describe, expect, test } from 'vitest'

const REPO = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../..'
)
const PAGE = readFileSync(path.join(REPO, 'docs/reference/keys.md'), 'utf8')

/** The tailwind package's live-test helpers, by path so this package's type check stays inside its sources. */
const HELPERS = '../../../tailwind/src/__tests__/fixture_project.ts'

interface LiveProject {
    linkPackage(edge: string, name: string): void
    entry(): { readonly kind: 'file'; readonly path: string }
    readonly root: string
    dispose(): void
}
interface NamespaceRecord {
    readonly root: string
    readonly groups: readonly { readonly values: readonly string[] }[]
}
interface LiveHost {
    loadState(root: string, entry: unknown): Promise<unknown>
    level2(): Promise<{
        result: { summary: { namespaces: readonly NamespaceRecord[] } }
    }>
    level1(
        root: string,
        options: { summary: boolean }
    ): Promise<{
        result: {
            summary: { classes: readonly { key: string | null }[] } | null
        }
    }>
    facts(
        candidates: readonly string[]
    ): Promise<{ result: { answers: Record<string, FactAnswer> } }>
    dispose(): Promise<void> | void
}

/** Each class the page places under a key, with where it says so. */
interface Claim {
    readonly className: string
    readonly key: string
    readonly where: string
}

const codes = (cell: string): string[] =>
    [...cell.matchAll(/`([^`]+)`/gu)].map((match) => match[1]!)

function claims(page: string): Claim[] {
    const found: Claim[] = []
    let table = false
    for (const [index, line] of page.split('\n').entries()) {
        if (/^\| Class \| Key \|$/u.test(line)) table = true
        else if (!line.startsWith('|')) table = false
        else if (table && !line.startsWith('| ---')) {
            // One key for the row, or one per class when the row pairs them.
            const [, classes = '', keys = ''] = line.split('|')
            const names = codes(classes)
            const named = codes(keys)
            for (const [at, className] of names.entries())
                found.push({
                    className,
                    key: named.length === names.length ? named[at]! : named[0]!,
                    where: `line ${index + 1}`,
                })
        }
        for (const span of codes(line))
            for (const write of span.matchAll(
                /(?:^|[\s{,])(\w+): ("[^"]*"|\[[^\]]*\])/gu
            )) {
                const value = JSON.parse(write[2]!) as string | string[]
                for (const className of [value].flat())
                    found.push({
                        className,
                        key: write[1]!,
                        where: `line ${index + 1}`,
                    })
            }
    }
    return found
}

/** The keys the page says no class is under: the code-span keys of the section's first sentence. */
function classless(page: string): string[] {
    const section = page.slice(page.indexOf('## Keys no class is under'))
    const paragraph = section.split('\n\n')[1]!
    return [...paragraph.matchAll(/`(\w+): "\[/gu)].map((match) => match[1]!)
}

/** The `@theme` examples the page writes, so its classes compile. */
const PAGE_THEME = ['--spacing-control: 0.75rem;', '--color-brand: #3366ff;']

/** One token per namespace of the page's table, each with a name of its own (`--font-ns6` is no `--font-weight-*`). */
const NAMESPACE_VALUES: Readonly<Record<string, string>> = {
    '--spacing': '1rem',
    '--color': '#123456',
    '--radius': '1rem',
    '--shadow': '0 1px 2px black',
    '--inset-shadow': 'inset 0 1px 2px black',
    '--text': '2rem',
    '--font': 'serif',
    '--font-weight': '900',
    '--leading': '2',
    '--tracking': '0.1em',
    '--blur': '3px',
    '--drop-shadow': '0 1px 2px black',
    '--perspective': '100px',
    '--aspect': '3 / 1',
    '--animate': 'spin 1s linear infinite',
    '--ease': 'cubic-bezier(0, 1, 0, 1)',
    '--container': '20rem',
    '--text-shadow': '0 1px 2px black',
}

/** A row of the namespace table: its namespace, and its keys, each with the edge it starts on (`(4.1+)`). */
interface NamespaceRow {
    readonly namespace: string
    readonly keys: readonly {
        readonly key: string
        readonly since: string | null
    }[]
}

function namespaceRows(page: string): NamespaceRow[] {
    const rows: NamespaceRow[] = []
    let table = false
    for (const line of page.split('\n')) {
        if (/^\| `@theme` namespace \| Keys it feeds \|$/u.test(line))
            table = true
        else if (!line.startsWith('|')) table = false
        else if (table && !line.startsWith('| ---')) {
            const [, names = '', keys = ''] = line.split('|')
            const namespace = /^`(--[a-z-]+)-\*`$/u.exec(names.trim())?.[1]
            if (namespace === undefined) continue
            rows.push({
                namespace,
                keys: keys.split(',').map((item) => ({
                    key: codes(item)[0]!,
                    since: /\((\d+\.\d+)\+\)/u.exec(item)?.[1] ?? null,
                })),
            })
        }
    }
    return rows
}

const tokenOf = (namespace: string): string =>
    `ns${Object.keys(NAMESPACE_VALUES).indexOf(namespace)}`

const cleanup: (() => unknown)[] = []
afterAll(async () => {
    for (const step of cleanup.toReversed()) await step()
})

test('the page makes claims the test reads', () => {
    expect(claims(PAGE).length).toBeGreaterThan(100)
    expect(classless(PAGE)).toEqual([
        'transition',
        'animationDuration',
        'MozOsxFontSmoothing',
    ])
    expect(claims(PAGE).filter((claim) => !isKeyName(claim.key))).toEqual([])
    const rows = namespaceRows(PAGE)
    expect(rows.map((row) => row.namespace)).toEqual(
        Object.keys(NAMESPACE_VALUES)
    )
    expect(
        rows.flatMap((row) => row.keys).filter(({ key }) => !isKeyName(key))
    ).toEqual([])
})

describe.each(['4.0.0', '4.1.10', '4.2.4', '4.3.5'])(
    'Tailwind %s',
    { timeout: 180_000 },
    (edge) => {
        test('every class the page places is under that key', async () => {
            const { FixtureProject, hostFor } = (await import(HELPERS)) as {
                FixtureProject: {
                    create(
                        edge: string,
                        files: Record<string, string>
                    ): LiveProject
                }
                hostFor(project: LiveProject): LiveHost
            }
            const theme = [
                ...PAGE_THEME,
                ...Object.entries(NAMESPACE_VALUES).map(
                    ([namespace, value]) =>
                        `${namespace}-${tokenOf(namespace)}: ${value};`
                ),
            ]
            const project = FixtureProject.create(edge, {
                'entry.css': `@import "tailwindcss";\n@theme {\n  ${theme.join('\n  ')}\n}\n`,
            })
            project.linkPackage(edge, '@tailwindcss/oxide')
            const host = hostFor(project)
            cleanup.push(
                () => host.dispose(),
                () => project.dispose()
            )
            await host.loadState(project.root, project.entry())
            const { summary } = (
                await host.level1(project.root, { summary: true })
            ).result
            const { namespaces } = (await host.level2()).result.summary
            const all = claims(PAGE)
            // Each class of a root that takes a namespace, written with that namespace's token.
            const probes = Object.keys(NAMESPACE_VALUES).map((namespace) => ({
                namespace,
                classes: namespaces
                    .filter((entry) =>
                        entry.groups.some((group) =>
                            group.values.includes(namespace)
                        )
                    )
                    .map((entry) => `${entry.root}-${tokenOf(namespace)}`),
            }))
            const { answers } = (
                await host.facts([
                    ...new Set([
                        ...all.map((claim) => claim.className),
                        ...probes.flatMap((probe) => probe.classes),
                    ]),
                ])
            ).result
            const keyOf = (className: string): string | null => {
                const answer = answers[className]
                if (answer?.ok !== true) return null
                const key = answer.used.fact.key
                return key.kind === 'key' ? key.key : 'utilities'
            }
            const wrong = all
                .filter((claim) => keyOf(claim.className) !== claim.key)
                .map(
                    (claim) =>
                        `${claim.where}: ${claim.className} is under ${keyOf(claim.className)}, not ${claim.key}`
                )
            expect(wrong).toEqual([])
            const withClasses = new Set(
                summary!.classes.map((entry) => entry.key)
            )
            expect(
                classless(PAGE).filter((key) => withClasses.has(key))
            ).toEqual([])
            const fed = Object.fromEntries(
                probes.map(({ namespace, classes }) => [
                    namespace,
                    [
                        ...new Set(
                            classes
                                .map(keyOf)
                                .filter(
                                    (key): key is string =>
                                        key !== null && key !== 'utilities'
                                )
                        ),
                    ].sort(),
                ])
            )
            const listed = Object.fromEntries(
                namespaceRows(PAGE).map((row) => [
                    row.namespace,
                    row.keys
                        .filter(
                            ({ since }) =>
                                since === null ||
                                Number(edge.split('.')[1]) >=
                                    Number(since.split('.')[1])
                        )
                        .map(({ key }) => key)
                        .sort(),
                ])
            )
            expect(listed).toEqual(fed)
        })
    }
)
