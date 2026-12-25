/**
 * The universe oracle on real Tailwinds: what it must find, that its compile-function prefilter loses no class, that it
 * finds a name held in an unquoted key outside the callback that accepts it, and that a shard without an answer is an
 * error.
 */
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { type Edge, edgePackage, tempProject } from '../edge_project.ts'
import {
    bundleWords,
    InstalledTailwind,
    OracleShardError,
    themeSuffixes,
    UNIVERSE_OPTIONS,
    UniverseOracle,
} from '../oracle/index.ts'
import { askShard, SHARD_LIMITS } from '../oracle/shards.ts'

const EDGES: readonly Edge[] = ['4.0.0', '4.3.5']
const CSS = '@import "tailwindcss";\n'

/** Roots whose values differ in kind: theme values, keywords, defaults, negatives, opaque callbacks. */
const NAMED_ROOTS = [
    'rounded',
    'filter',
    'inset-shadow',
    'max-w',
    'text',
    'bg',
    '-bg-conic',
    'order',
]

const sheetOf = (directory: string, css = CSS) => ({ base: directory, css })

for (const edge of EDGES)
    describe(
        `the universe oracle on Tailwind ${edge}`,
        { timeout: 240_000 },
        () => {
            const directory = edgePackage(edge, 'tailwindcss')
            const oracle = new UniverseOracle(new InstalledTailwind(directory))

            test('it finds defaults, keywords, theme values of other namespaces, and companions', async () => {
                const { classes, registry } = await oracle.classes(
                    sheetOf(directory),
                    {
                        kind: 'roots',
                        roots: [
                            ...NAMED_ROOTS,
                            'backdrop-filter',
                            'max-w-screen',
                        ],
                    }
                )
                const found = (name: string) => classes.get(name)
                expect(found('filter-none')?.sources).toContain('bundle')
                expect(found('rounded-md')?.companion).toBe(false)
                expect(found('max-w-screen-sm')?.companion).toBe(false)
                expect(found('text-sm--line-height')?.companion).toBe(true)
                expect(registry.functional.map(([root]) => root)).toContain(
                    'rounded'
                )
                for (const absent of ['rounded-typoed', 'p-4', 'bg-red-500/50'])
                    expect(found(absent)).toBeUndefined()
            })

            test('the prefilter loses no class of a sample of roots', async () => {
                const registry = await oracle.registry(sheetOf(directory))
                const roots = [
                    ...new Set([
                        ...NAMED_ROOTS,
                        ...registry.functional
                            .map(([root]) => root)
                            .filter((_, at) => at % 24 === 0),
                    ]),
                ]
                const words = [
                    ...new Set([
                        ...(await bundleWords(oracle.install.bundle)),
                        ...registry.theme.flatMap(({ key }) => [
                            ...themeSuffixes(key),
                        ]),
                    ]),
                ]
                const ask = (
                    prefilter: boolean,
                    names: readonly string[],
                    crossed: readonly string[]
                ) =>
                    askShard<'classes'>({
                        tailwind: directory,
                        sheet: sheetOf(directory),
                        task: {
                            kind: 'classes',
                            names,
                            crosses: [{ roots: crossed, words, prefilter }],
                        },
                    })
                // `text-left` is a static, `rounded-tl` a bare root, `text-shadow-sm` a longer root's: proposed as such.
                const bare = registry.functional.map(([root]) => root)
                const longer = bare.filter((root) =>
                    roots.some((short) => root.startsWith(`${short}-`))
                )
                const [filtered, whole] = await Promise.all([
                    ask(
                        true,
                        [...registry.statics, ...bare],
                        [...roots, ...longer]
                    ),
                    ask(false, [], roots),
                ])
                expect(whole.names.length).toBeGreaterThan(200)
                const kept = new Set(filtered.names)
                expect(whole.names.filter((name) => !kept.has(name))).toEqual(
                    []
                )
            })

            test('variants: theme values and one-level compounds are live, open variants are no obligation', async () => {
                const { segments, open } = await oracle.variants(
                    sheetOf(
                        directory,
                        `${CSS}@theme { --breakpoint-n: 61rem; }\n@custom-variant probe-first (&[data-probe="first"]);\n`
                    ),
                    await oracle.registry(
                        sheetOf(
                            directory,
                            `${CSS}@theme { --breakpoint-n: 61rem; }\n`
                        )
                    ),
                    false
                )
                const live = new Set(
                    segments
                        .filter((segment) => segment.live)
                        .map(({ segment }) => segment)
                )
                expect(
                    [
                        'hover',
                        'n',
                        'max-n',
                        '@sm',
                        '@max-sm',
                        'group-hover',
                        'probe-first',
                        'group-probe-first',
                    ].filter((segment) => !live.has(segment))
                ).toEqual([])
                expect(live.has('max-typoed')).toBe(false)
                expect(open).toContain('data')
            })

            test('a word in an unquoted key outside its callback is in the universe', async () => {
                const copy = fs.realpathSync(
                    tempProject({}, 'tx-oracle-bundle-')
                )
                fs.cpSync(directory, copy, { recursive: true })
                let patched = 0
                for (const name of fs.readdirSync(path.join(copy, 'dist'))) {
                    if (!name.endsWith('.mjs')) continue
                    const file = path.join(copy, 'dist', name)
                    const source = fs.readFileSync(file, 'utf8')
                    const changed = source.replace(
                        /functional\("filter",(\w+)=>\{/u,
                        (head, value: string) => {
                            patched++
                            return `${head}if(${value}.value&&Object.hasOwn(FRESH,${value}.value.value))return[{kind:"declaration",property:"filter",value:FRESH[${value}.value.value],important:false}];`
                        }
                    )
                    if (changed !== source)
                        fs.writeFileSync(
                            file,
                            `var FRESH={freshprobe:"blur(3px)"};${changed}`
                        )
                }
                expect(patched).toBe(1)
                const mutant = new UniverseOracle(new InstalledTailwind(copy))
                const scope = { kind: 'roots', roots: ['filter'] } as const
                const { classes } = await mutant.classes(sheetOf(copy), scope)
                expect(classes.get('filter-freshprobe')?.sources).toEqual([
                    'bundle',
                ])
                const stock = await oracle.classes(sheetOf(directory), scope)
                expect(stock.classes.has('filter-freshprobe')).toBe(false)
            })

            test('a shard that gives no answer is an error, never an empty answer', async () => {
                const late = new UniverseOracle(
                    new InstalledTailwind(directory),
                    {
                        ...UNIVERSE_OPTIONS,
                        limits: { ...SHARD_LIMITS, timeoutMs: 1 },
                    }
                )
                await expect(late.registry(sheetOf(directory))).rejects.toThrow(
                    /oracle shard registry .*: no answer in 1 ms/u
                )
                const starved = new UniverseOracle(
                    new InstalledTailwind(directory),
                    {
                        ...UNIVERSE_OPTIONS,
                        limits: { ...SHARD_LIMITS, heapMegabytes: 4 },
                    }
                )
                await expect(
                    starved.registry(sheetOf(directory))
                ).rejects.toThrow(OracleShardError)
                await expect(
                    oracle.registry(
                        sheetOf(directory, '@plugin "./missing.mjs";')
                    )
                ).rejects.toThrow(OracleShardError)
            })
        }
    )
