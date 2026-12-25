// Live tier: the host protocol through the real child on the oldest and newest edges. Level 1 and Level 2
// knowledge stay in the child; summaries, used classes, scans and builds come back as validated records; each failure
// carries its diagnostic code.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, test } from 'vitest'
import type { FactAnswer, UsedClass } from '@tailwind-x/model'
import type { ChildTailwindHost } from '../host/child_host.ts'
import { HostRequestError } from '../host/errors.ts'
import { FixtureProject, hostFor } from './fixture_project.ts'

const SHADCN = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../testkit/fixtures'
)
const fixture = (file: string) => readFileSync(path.join(SHADCN, file), 'utf8')

const cleanup: (() => unknown)[] = []
afterAll(async () => {
    for (const step of cleanup.splice(0)) await step()
})

function open(
    edge: '4.0.0' | '4.3.5' | null,
    files: Record<string, string>,
    packages: readonly string[] = []
) {
    const project = FixtureProject.create(edge, files)
    if (edge !== null)
        for (const name of packages) project.linkPackage(edge, name)
    const host = hostFor(project)
    cleanup.push(
        () => host.dispose(),
        () => project.dispose()
    )
    return { project, host }
}

function used(
    answers: Readonly<Record<string, FactAnswer>>,
    candidate: string
): UsedClass {
    const answer = answers[candidate]
    if (answer?.ok !== true)
        throw new Error(`${candidate}: ${answer?.reason ?? 'no answer'}`)
    return answer.used
}

const keyOf = (usedClass: UsedClass): string =>
    usedClass.fact.key.kind === 'key'
        ? usedClass.fact.key.key
        : `utilities(${usedClass.fact.key.reason})`

async function failureOf(reply: Promise<unknown>) {
    const error = await reply.catch((e: unknown) => e)
    expect(error).toBeInstanceOf(HostRequestError)
    return error as HostRequestError
}

const CARD =
    '@import "tailwindcss";\n@utility card {\n    gap: var(--card-gap);\n    padding: 1rem;\n}\n'

// Live: each edge loads Tailwind and extracts Level 1 in a child (~1–3 s on a quiet machine).
describe.each(['4.0.0', '4.3.5'] as const)(
    'host protocol on %s',
    { timeout: 120_000 },
    (edge) => {
        let levelOne: { host: ChildTailwindHost; project: FixtureProject }
        let built: { digest: string; computeMs: number }

        test('level1 keeps the knowledge in the child and answers a knowledge-sized summary', async () => {
            levelOne = open(edge, { 'entry.css': CARD }, ['@tailwindcss/oxide'])
            const reply = await levelOne.host.level1(levelOne.project.root, {
                summary: true,
            })
            const { readSetDigest, computeMs } = reply
            const result = reply.result.summary!
            expect(reply.result.stored).toEqual({
                read: 'none',
                written: false,
            })
            built = { digest: result.digest, computeMs }
            expect(result.tailwind.version).toBe(edge)
            expect(result.digest).toMatch(/^sha256:/u)
            expect(readSetDigest).toMatch(/^sha256:/u)
            expect(computeMs).toBeGreaterThan(0)
            expect(result.classes.length).toBeGreaterThan(10_000)
            const byName = new Map(
                result.classes.map((entry) => [entry.name, entry])
            )
            expect(byName.get('p-4')).toMatchObject({
                key: 'padding',
                modifiers: null,
            })
            const red = byName.get('bg-red-500')!
            expect(red.key).toBe('backgroundColor')
            expect(result.modifierLists[red.modifiers!]).toContain('50')
            // Every class has a key, or none when it emits no CSS.
            expect(
                result.classes.every(
                    (entry) => entry.key === null || entry.key.length > 0
                )
            ).toBe(true)
            expect(
                result.variants.some((variant) => variant.name === 'hover')
            ).toBe(true)
            expect(result.namespaces.length).toBeGreaterThan(0)
            const targets = new Map(
                result.variantTargets.map((entry) => [
                    entry.selector,
                    entry.variant,
                ])
            )
            expect(targets.get('&::placeholder')).toBe('placeholder')
            expect(targets.get('&::before')).toBe('before')
            expect(targets.get('&::after')).toBe('after')
            expect(targets.get('&::file-selector-button')).toBe('file')
            // Several foreign rules name the variant together; variants that keep the element are never listed.
            const variants = new Set(targets.values())
            for (const name of ['marker', 'selection', '*'])
                expect(variants.has(name)).toBe(true)
            for (const name of ['open', 'inert', 'ltr', 'rtl', 'dark', 'hover'])
                expect(variants.has(name)).toBe(false)
            // A placeholder utility's fact targets the selector its variant maps.
            const facts = await levelOne.host.facts(['placeholder-red-500'])
            expect(
                targets.get(
                    used(facts.result.answers, 'placeholder-red-500').fact
                        .target
                )
            ).toBe('placeholder')
        })

        test('level1 is kept per Tailwind package in the child: asked again, it answers from memory', async () => {
            const { host, project } = levelOne
            await host.loadState(project.root, project.entry())
            const again = await host.level1(project.root, { summary: true })
            expect(again.result.summary!.digest).toBe(built.digest)
            // The session asks without it: a reload moves no Level 1 summary over IPC.
            expect((await host.level1(project.root)).result.summary).toBeNull()
            expect(again.computeMs).toBeLessThan(built.computeMs / 4)
            expect(host.spawns).toBe(1)
        })

        test('facts answer used classes as written: variants outermost first, important on either side', async () => {
            const { result } = await levelOne.host.facts([
                'md:hover:bg-red-50',
                '!p-4',
                'p-4!',
                'md:!p-4',
                'p-4',
                'p-[13px]',
                'bg-red-500/50',
                '[&>*]:p-4',
                'group-hover:p-4',
            ])
            expect(used(result.answers, 'md:hover:bg-red-50')).toMatchObject({
                variants: ['md', 'hover'],
                base: 'bg-red-50',
                important: false,
                fact: { candidate: 'bg-red-50' },
            })
            for (const candidate of ['!p-4', 'p-4!', 'md:!p-4'])
                expect(used(result.answers, candidate)).toMatchObject({
                    base: 'p-4',
                    important: true,
                })
            expect(used(result.answers, '[&>*]:p-4').variants).toEqual([
                '[&>*]',
            ])
            expect(used(result.answers, 'group-hover:p-4').variants).toEqual([
                'group-hover',
            ])
            const p4 = used(result.answers, 'p-4')
            const arbitrary = used(result.answers, 'p-[13px]')
            expect(keyOf(p4)).toBe('padding')
            // Certified at its inserted rank, an arbitrary padding sorts with p-4: the same flags.
            expect(keyOf(arbitrary)).toBe('padding')
            expect(arbitrary.flags).toBe(p4.flags)
            expect(keyOf(used(result.answers, 'bg-red-500/50'))).toBe(
                'backgroundColor'
            )
        })

        test('an invalid candidate is a per-candidate failure with its reason', async () => {
            const { result } = await levelOne.host.facts([
                'nope-1',
                'zz:p-4',
                'md:nope',
                'p-4',
            ])
            const noUtility = { unavailable: false, nearest: [] }
            expect(result.answers['nope-1']).toEqual({
                ok: false,
                reason: '"nope-1" is not a Tailwind utility',
                ...noUtility,
            })
            expect(result.answers['zz:p-4']).toEqual({
                ok: false,
                reason: '"zz" is not a Tailwind variant',
                ...noUtility,
            })
            expect(result.answers['md:nope']).toEqual({
                ok: false,
                reason: '"nope" is not a Tailwind utility',
                ...noUtility,
            })
            expect(result.answers['p-4']?.ok).toBe(true)
        })

        test('level2 runs Level 2 over Level 1 in the child: a project utility places a variable Tailwind lacks (I6′)', async () => {
            const { host, project } = levelOne
            const before = await host.facts(['[--card-gap:12px]'])
            expect(
                keyOf(used(before.result.answers, '[--card-gap:12px]'))
            ).toBe('utilities(no-property)')
            await host.loadState(project.root, project.entry())
            const { result } = await host.level2()
            expect(result.added).toEqual(['card'])
            expect(result.removed).toEqual([])
            expect(
                result.summary.classes.find((entry) => entry.name === 'card')
                    ?.key
            ).toBe('gap')
            const after = await host.facts(['[--card-gap:12px]', 'card', 'p-4'])
            expect(keyOf(used(after.result.answers, '[--card-gap:12px]'))).toBe(
                'gap'
            )
            expect(keyOf(used(after.result.answers, 'card'))).toBe('gap')
            expect(keyOf(used(after.result.answers, 'p-4'))).toBe('padding')
        })

        test('a loaded state without its knowledge answers no facts', async () => {
            const { host, project } = levelOne
            await host.loadState(project.root, project.entry())
            const error = await failureOf(host.facts(['p-4']))
            expect(error.failure.reason).toBe('not-loaded')
        })

        test('build uses the retained compiler; reset drops it', async () => {
            const { host, project } = levelOne
            await host.loadState(project.root, project.entry())
            expect((await host.build(['p-4'])).result.css).toContain('.p-4')
            expect((await host.build(['m-2'])).result.css).toContain('.p-4')
            await host.reset()
            const fresh = (await host.build(['m-2'])).result.css
            expect(fresh).toContain('.m-2')
            expect(fresh).not.toContain('.p-4')
        })

        test('scan runs the root’s Oxide over files and projected contents', async () => {
            const { host, project } = levelOne
            project.write(
                'src/app.tsx',
                'export const App = () => <div className="md:hover:bg-red-50 p-4" />\n'
            )
            const { result } = await host.scan(
                project.root,
                [project.path('src/app.tsx')],
                [{ content: 'const box = "flex gap-2"', extension: 'ts' }]
            )
            expect(result.candidates).toEqual(
                expect.arrayContaining([
                    'md:hover:bg-red-50',
                    'p-4',
                    'flex',
                    'gap-2',
                ])
            )
            expect(result.candidates).toEqual([...result.candidates].sort())
        })

        test('the shadcn stylesheet keeps duration-300 under transitionDuration (the stable-key rule through the child)', async () => {
            const { host, project } = open(edge, {
                'globals.css': fixture('shadcn/globals.css'),
                'shadcn-tailwind.css': fixture('shadcn/shadcn-tailwind.css'),
            })
            project.linkPackage('4.3.5', 'tw-animate-css')
            await host.level1(project.root)
            await host.loadState(project.root, project.entry('globals.css'))
            const { result } = await host.level2()
            expect(result.added).toContain('animate-in')
            const facts = await host.facts([
                'duration-300',
                'ease-in-out',
                'animate-in',
            ])
            expect(keyOf(used(facts.result.answers, 'duration-300'))).toBe(
                'transitionDuration'
            )
            expect(keyOf(used(facts.result.answers, 'ease-in-out'))).toBe(
                'transitionTimingFunction'
            )
            expect(keyOf(used(facts.result.answers, 'animate-in'))).toBe(
                'animation'
            )
            // The Level 2 summary takes a Level 1 class's key from Level 1 (the stable-key rule) and derives only added classes:
            // every key it lists is the key of the class's own fact.
            const sample = result.summary.classes.filter(
                (entry, index) =>
                    index % 50 === 0 || result.added.includes(entry.name)
            )
            const checked = (
                await host.facts(sample.map((entry) => entry.name))
            ).result.answers
            for (const entry of sample) {
                const answer = checked[entry.name]
                const key =
                    answer?.ok === true
                        ? answer.used.fact.key.kind === 'key'
                            ? answer.used.fact.key.key
                            : 'utilities'
                        : null
                expect({ name: entry.name, key }).toEqual({
                    name: entry.name,
                    key: entry.key,
                })
            }
        })

        test('a plugin’s classes are added by level2 with their keys', async () => {
            const { host, project } = open(edge, {
                'entry.css':
                    '@import "tailwindcss";\n@plugin "./tab_size.mjs";\n',
                'tab_size.mjs': fixture('plugins/tab_size.mjs'),
            })
            await host.level1(project.root)
            await host.loadState(project.root, project.entry())
            const { result } = await host.level2()
            // Tailwind 4.3 has its own tab-*: the plugin adds a registration, not a class.
            expect(result.added).toEqual(
                edge === '4.0.0'
                    ? ['tab-2', 'tab-4', 'tab-8', 'text-glow']
                    : ['text-glow']
            )
            // Its second registration changes every core tab-* class it matches: Level 2 recompiles them.
            // (4.0.0 has no tab-* of its own: nothing to change.)
            expect(
                ['tab-2', 'tab-4', 'tab-8'].filter((name) =>
                    result.changed.includes(name)
                )
            ).toEqual(edge === '4.3.5' ? ['tab-2', 'tab-4', 'tab-8'] : [])
            const facts = await host.facts(['tab-4', 'tab-[3]', 'text-glow'])
            const tab = used(facts.result.answers, 'tab-4').fact
            expect(tab.declarations.map((item) => item.property)).toEqual(
                edge === '4.0.0' ? ['tabSize'] : ['tabSize', 'tabSize']
            )
            expect(keyOf(used(facts.result.answers, 'tab-4'))).toBe('tabSize')
            expect(keyOf(used(facts.result.answers, 'tab-[3]'))).toBe('tabSize')
            expect(keyOf(used(facts.result.answers, 'text-glow'))).toBe(
                'textShadow'
            )
        })
    }
)

const SOURCES = {
    'styles/app.css':
        '@import "tailwindcss" source(none);\n@source "../lib/**/*.ts";\n',
    'lib/a.ts': 'export const a = "p-4"\n',
    'lib/deep/b.ts': 'export const b = "m-2"\n',
    'lib/c.js': 'export const c = "flex"\n',
    'src/app.tsx': 'export const App = () => <div className="p-1" />\n',
}

describe.each(['4.0.0', '4.3.5'] as const)(
    'entry sources on %s',
    { timeout: 120_000 },
    (edge) => {
        test('loadState reports the entry’s @source globs; files enumerates them with the root’s Oxide', async () => {
            const { host, project } = open(edge, SOURCES, [
                '@tailwindcss/oxide',
            ])
            const { result } = await host.loadState(
                project.root,
                project.entry('styles/app.css')
            )
            expect(result.autoSource).toBe('none')
            expect(result.sources).toEqual([
                {
                    base: project.path('styles'),
                    pattern: '../lib/**/*.ts',
                    negated: false,
                },
            ])
            const { files } = (
                await host.files(project.root, result.sources, false)
            ).result
            expect(files).toEqual([
                project.path('lib/a.ts'),
                project.path('lib/deep/b.ts'),
            ])
        })

        test('automatic detection adds the project’s own files from the root', async () => {
            const { host, project } = open(
                edge,
                { ...SOURCES, 'styles/auto.css': '@import "tailwindcss";\n' },
                ['@tailwindcss/oxide']
            )
            const { result } = await host.loadState(
                project.root,
                project.entry('styles/auto.css')
            )
            expect(result.autoSource).toBeNull()
            expect(result.sources).toEqual([])
            const { files } = (
                await host.files(project.root, result.sources, true)
            ).result
            expect(files).toEqual(
                expect.arrayContaining([
                    project.path('lib/a.ts'),
                    project.path('src/app.tsx'),
                ])
            )
            expect(files.some((file) => file.includes('node_modules'))).toBe(
                false
            )
            expect(files).toEqual([...files].sort())
        })

        test.runIf(edge !== '4.0.0')(
            '@source not removes what it matches (4.1+)',
            async () => {
                const { host, project } = open(
                    edge,
                    {
                        ...SOURCES,
                        'styles/app.css':
                            '@import "tailwindcss" source(none);\n@source "../lib/**/*.ts";\n@source not "../lib/deep";\n',
                    },
                    ['@tailwindcss/oxide']
                )
                const { result } = await host.loadState(
                    project.root,
                    project.entry('styles/app.css')
                )
                expect(result.sources.map((entry) => entry.negated)).toEqual([
                    false,
                    true,
                ])
                const { files } = (
                    await host.files(project.root, result.sources, false)
                ).result
                expect(files).toEqual([project.path('lib/a.ts')])
            }
        )

        test('source("…") names where automatic detection starts', async () => {
            const { host, project } = open(
                edge,
                {
                    ...SOURCES,
                    'styles/app.css':
                        '@import "tailwindcss" source("../src");\n',
                },
                ['@tailwindcss/oxide']
            )
            const { result } = await host.loadState(
                project.root,
                project.entry('styles/app.css')
            )
            // As Tailwind gives it: the pattern relative to the stylesheet's directory, which Oxide resolves.
            expect(result.autoSource).toEqual({
                base: project.path('styles'),
                pattern: '../src',
            })
            const root = result.autoSource as { base: string; pattern: string }
            const { files } = (
                await host.files(
                    project.root,
                    [{ ...root, negated: false }, ...result.sources],
                    false
                )
            ).result
            expect(files).toEqual([project.path('src/app.tsx')])
        })
    }
)

describe(
    'host failures carry their diagnostic codes',
    { timeout: 60_000 },
    () => {
        test('Tailwind missing from the root is TX1402', async () => {
            const { host, project } = open(null, {})
            const error = await failureOf(host.level1(project.root))
            expect(error).toMatchObject({
                code: 'TX1402',
                failure: { reason: 'tailwind-missing' },
            })
        })

        test('a Tailwind without the design-system APIs is TX1404', async () => {
            const { host, project } = open(null, {
                'node_modules/tailwindcss/package.json': JSON.stringify({
                    name: 'tailwindcss',
                    version: '4.9.0',
                    type: 'module',
                    exports: { '.': './index.js' },
                }),
                'node_modules/tailwindcss/index.js':
                    'export async function __unstable__loadDesignSystem() { return {} }\nexport async function compile() { return { build: () => "" } }\n',
                'node_modules/tailwindcss/index.css': '',
            })
            const error = await failureOf(host.level1(project.root))
            expect(error).toMatchObject({
                code: 'TX1404',
                failure: { reason: 'tailwind-unsupported' },
            })
        })

        test('Oxide missing from the root is TX1405', async () => {
            const { host, project } = open('4.3.5', {})
            const error = await failureOf(
                host.scan(
                    project.root,
                    [],
                    [{ content: 'p-4', extension: 'html' }]
                )
            )
            expect(error).toMatchObject({
                code: 'TX1405',
                failure: { reason: 'oxide-unavailable' },
            })
        })

        test('an Oxide without a Scanner is TX1405', async () => {
            const { host, project } = open('4.3.5', {
                'node_modules/@tailwindcss/oxide/package.json': JSON.stringify({
                    name: '@tailwindcss/oxide',
                    version: '4.3.5',
                    main: 'index.js',
                }),
                'node_modules/@tailwindcss/oxide/index.js':
                    'module.exports = {}\n',
            })
            const error = await failureOf(host.scan(project.root, [], []))
            expect(error).toMatchObject({
                code: 'TX1405',
                failure: { reason: 'oxide-unavailable' },
            })
        })

        test('a tx.config that is not data is TX0001', async () => {
            const { host, project } = open('4.3.5', {
                'tx.config.ts': 'export default { entry: () => "app.css" }\n',
            })
            const error = await failureOf(
                host.config(project.root, project.path('tx.config.ts'))
            )
            expect(error).toMatchObject({
                code: 'TX0001',
                failure: { reason: 'config-not-serializable' },
            })
        })

        test('a host that exits is TX1406, and the next request respawns it', async () => {
            const { host, project } = open('4.3.5', {
                'entry.css': '@import "tailwindcss";\n@plugin "./crash.mjs";\n',
                'crash.mjs': 'process.exit(5)\n',
            })
            const error = await host
                .loadState(project.root, project.entry())
                .catch((e: unknown) => e)
            expect(error).toMatchObject({ code: 'TX1406', exitCode: 5 })
            await expect(host.level1(project.root)).resolves.toBeDefined()
            expect(host.spawns).toBe(2)
        })
    }
)
