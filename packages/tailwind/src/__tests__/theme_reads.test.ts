// Live tier: per-class theme reads, utility registrations, `important`, the outline and ClassOrder,
// on every edge.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, test } from 'vitest'
import type { RootValueRecord } from '@tailwind-x/model'
import { compileClasses } from '../evidence/catalogue.ts'
import { ClassOrder } from '../evidence/class_order.ts'
import { ClassUniverse } from '../evidence/class_universe.ts'
import { extractEvidence } from '../evidence/extract.ts'
import { outlineOf } from '../evidence/outline.ts'
import { EDGES, type Edge, loadEdgeDesignSystem } from './edges.ts'

const TAILWIND = { version: 'edge', packageDigest: 'sha256:-' }
const fixtures = mkdtempSync(path.join(tmpdir(), 'tx-reads-'))
afterAll(() => rmSync(fixtures, { recursive: true, force: true }))

const plugin = path.join(fixtures, 'plugin.mjs')
writeFileSync(
    plugin,
    "export default { handler({ matchUtilities }) { matchUtilities({ 'fx-pad': (value) => ({ padding: value }) }, { values: { sm: '1px' } }) } }\n"
)

type Loaded = Awaited<ReturnType<typeof loadEdgeDesignSystem>>

const outline = (
    { ds, version }: Loaded,
    rootValues: readonly RootValueRecord[] = []
) =>
    outlineOf(
        ds,
        { ...TAILWIND, version },
        new ClassUniverse(ds, rootValues).proposals()
    )

/** Every `step`-th class plus the named ones: a subset spread over the whole catalogue. */
const sample = (
    names: readonly string[],
    step: number,
    named: readonly string[]
) => [...new Set([...named, ...names.filter((_, index) => index % step === 0)])]

describe.each(EDGES)('tailwindcss %s', { timeout: 60_000 }, (edge: Edge) => {
    test('each class records the theme keys and namespaces its compile looks up', async () => {
        const { ds, version } = await loadEdgeDesignSystem(edge)
        const { evidence } = extractEvidence(ds, { ...TAILWIND, version })
        const byName = new Map(
            evidence.catalogue.map((entry) => [entry.name, entry])
        )
        expect(evidence.predictable).toBe(true)
        expect(byName.get('bg-red-500')?.themeKeys).toEqual(
            expect.arrayContaining([
                '--background-color-red-500',
                '--color-red-500',
            ])
        )
        expect(byName.get('text-lg')?.themeKeys).toContain(
            '--text-lg--line-height'
        )
        expect(byName.get('container')?.themeNamespaces).toContain(
            '--breakpoint'
        )
        // `transition` makes no theme lookup: its CSS names var(--default-transition-duration) literally.
        expect(byName.get('transition')?.themeKeys).toEqual([])
        const transitionValues = byName
            .get('transition')
            ?.entries.flatMap((entry) =>
                entry.declarations.map((declaration) => declaration.value)
            )
        expect(transitionValues?.join(' ')).toContain(
            'var(--default-transition-duration)'
        )
        // A theme-reading class is the norm: most classes record at least one key.
        const reading = evidence.catalogue.filter(
            (entry) => entry.themeKeys.length > 0
        ).length
        expect(reading / evidence.catalogue.length).toBeGreaterThan(0.5)
    })

    test('a subset compiled alone, in reverse, equals the full extraction for those classes', async () => {
        const full = await loadEdgeDesignSystem(edge)
        const { evidence } = extractEvidence(full.ds, {
            ...TAILWIND,
            version: full.version,
        })
        const names = evidence.catalogue.map((entry) => entry.name)
        const subset = sample(names, 97, [
            'bg-red-500',
            'text-lg',
            'container',
            'shadow-sm',
            'p-4',
            'font-sans',
        ])
        const alone = await loadEdgeDesignSystem(edge)
        const compiled = compileClasses(
            alone.ds,
            subset.toReversed()
        ).toReversed()
        const byName = new Map(
            evidence.catalogue.map((entry) => [entry.name, entry])
        )
        const shape = (entry: (typeof compiled)[number]) => ({
            name: entry.name,
            candidate: entry.candidate,
            entries: entry.entries,
            properties: entry.properties,
            themeKeys: entry.themeKeys,
            themeNamespaces: entry.themeNamespaces,
        })
        expect(compiled.map(shape)).toEqual(
            subset.map((name) => shape(byName.get(name)!))
        )
        expect(compiled.every((entry) => entry.order === null)).toBe(true)
    })

    test('utilities count registrations: @utility and plugins add theirs', async () => {
        const level1 = await loadEdgeDesignSystem(edge)
        const project = await loadEdgeDesignSystem(
            edge,
            `@import "tailwindcss";\n@utility tab-4 { tab-size: 4; }\n@utility flex { display: flex; }\n@plugin "${plugin}";\n`
        )
        const count = (counted: ReturnType<typeof outlineOf>) =>
            new Map(
                counted.utilities.map((entry) => [
                    entry.name,
                    entry.registrations,
                ])
            )
        const before = count(outline(level1))
        const after = count(outline(project))
        expect(before.has('tab-4')).toBe(false)
        expect(after.get('tab-4')).toBe(1)
        expect(after.get('flex')).toBe((before.get('flex') ?? 0) + 1)
        expect(after.has('fx-pad')).toBe(true)
        expect(before.has('fx-pad')).toBe(false)
    })

    test('important is recorded', async () => {
        const plain = await loadEdgeDesignSystem(edge)
        const important = await loadEdgeDesignSystem(
            edge,
            '@import "tailwindcss" important;'
        )
        expect(outline(plain).important).toBe(false)
        expect(outline(important).important).toBe(true)
    })

    test('the outline compiles nothing and agrees with the evidence', async () => {
        const fresh = await loadEdgeDesignSystem(edge)
        const { evidence } = extractEvidence(fresh.ds, {
            ...TAILWIND,
            version: fresh.version,
        })
        const { ds, version } = await loadEdgeDesignSystem(edge)
        const outlined = outline({ ds, version }, evidence.rootValues)
        // A capture after the outline still sees the compile's reads: the outline compiled nothing, no unlisted class
        // either.
        const [bg, rounded] = compileClasses(ds, ['bg-red-500', 'rounded'])
        expect(bg?.themeKeys).toContain('--color-red-500')
        expect(rounded?.themeKeys).toContain('--radius')
        // Every name the outline proposes is a class of the evidence, or was tried and emits nothing.
        expect([...outlined.classes].sort()).toEqual(
            [...evidence.catalogue, ...evidence.attempts]
                .map((entry) => entry.name)
                .sort()
        )
        expect([
            outlined.theme,
            outlined.namespaces,
            outlined.utilities,
            outlined.predictable,
        ]).toEqual([
            evidence.theme,
            evidence.namespaces,
            evidence.utilities,
            evidence.predictable,
        ])
    })

    test('ClassOrder agrees with the whole-catalogue getClassOrder', async () => {
        const { ds } = await loadEdgeDesignSystem(edge)
        const names = ds.getClassList().map(([name]) => name)
        const order = new ClassOrder(ds)
        const positions = order.positions(names)
        let seed = 7
        const next = () => {
            seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648
            return names[seed % names.length]!
        }
        for (let pair = 0; pair < 200; pair += 1) {
            const a = next()
            const b = next()
            const expected = Math.sign(
                Number(positions.get(a)! - positions.get(b)!)
            )
            expect(Math.sign(order.compare(a, b))).toBe(expected)
        }
        const some = sample(names, 211, []).toReversed()
        expect(order.sort(some)).toEqual(
            [...some].sort((a, b) =>
                Number(positions.get(a)! - positions.get(b)!)
            )
        )
    })
})
