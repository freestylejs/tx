import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
    type CatalogueClass,
    CatalogueSummary,
    LevelOneKnowledge,
    LevelOneRecord,
    RecordDecodeError,
    TailwindEvidence,
    themeSurface,
} from '@tailwind-x/model'
import { describe, test } from 'vitest'
import { CORE, cls, state } from './support/evidence.ts'

const REGISTRATION = {
    name: '--tw-border-style',
    syntax: '"*"',
    inherits: 'false',
    initialValue: 'solid',
}

const withProperties = (item: CatalogueClass): CatalogueClass => ({
    ...item,
    properties: [REGISTRATION],
    themeKeys: [`--${item.name}`],
})

/** A Level 1 record over a small catalogue that repeats what Tailwind's repeats: declarations, parses, `@property` lists. */
function record(): LevelOneRecord {
    const evidence = TailwindEvidence.make(
        state([
            ...CORE,
            withProperties(cls('border', [['border-width', '1px']])),
            withProperties(cls('border-2', [['border-width', '2px']])),
            withProperties(cls('border-4', [['border-width', '4px']])),
            // Two classes with one declaration: it is stored once.
            cls('w-full', [['width', '100%']]),
            cls('size-full', [['width', '100%']]),
        ])
    )
    const knowledge = new LevelOneKnowledge(evidence)
    const sketches = knowledge.sketches()
    const keys = new Map(
        sketches.map((sketch) => [sketch.candidate, sketch.key])
    )
    const summary = CatalogueSummary.make({
        tailwind: evidence.tailwind,
        digest: evidence.digest,
        prefix: null,
        classes: evidence.catalogue.map((item, index) => ({
            name: item.name,
            key: keys.get(item.name) ?? null,
            modifiers: index % 2 === 0 ? null : 0,
            ...(index % 3 === 0 ? {} : { properties: 0 }),
            ...(index % 2 === 0 ? {} : { admission: 0 }),
        })),
        modifierLists: [['50', '75']],
        admissionSignatures: [
            { target: '', writes: [['width', [['width', 63]]]], readers: [] },
        ],
        propertyLists: [['width', 'height']],
        examples: [
            { key: 'width', name: 'w-4', declarations: ['width: 1rem'] },
        ],
        variants: [],
        namespaces: [],
        variantTargets: [],
    })
    const surface = themeSurface({
        prefix: null,
        namespaces: [],
        variantNamespaces: [],
        keyRoots: new Map(),
        classKeys: new Map(),
        theme: [],
    })
    return { evidence, summary, sketches, surface }
}

interface Wire {
    readonly value: {
        readonly evidence: {
            readonly catalogue: {
                readonly candidates: readonly unknown[]
                readonly declarations: readonly unknown[]
                readonly properties: readonly unknown[]
                readonly rows: unknown[][]
            }
        }
        readonly sketches: {
            readonly keys: readonly string[]
            readonly cells: readonly unknown[]
            readonly variables: readonly unknown[]
        }
    }
}

/** The table JSON text gives: each distinct value once, by first occurrence. */
function byJsonText(values: readonly unknown[]): unknown[] {
    const seen = new Map<string, unknown>()
    for (const value of values) {
        const text = JSON.stringify(value)
        if (!seen.has(text)) seen.set(text, value)
    }
    return [...seen.values()]
}

/** A character no generated text holds: a key that joined texts with it would merge values. */
const SEPARATOR = '\u0000'
const registration = (
    name: string,
    syntax: string | null,
    initialValue: string | null = null
) => ({ name, syntax, inherits: null, initialValue })

/** Values that a key losing a text boundary, a null, a flag or a list length would wrongly merge. */
function lookalikes(): LevelOneRecord {
    const base = record()
    const classes: CatalogueClass[] = [
        cls('a-1', [[`p${SEPARATOR}q`, 'v']]),
        cls('a-2', [['p', `q${SEPARATOR}v`]]),
        cls('a-3', [['p', 'q']]),
        cls('a-4', [['p', 'q!']]),
        cls('a-5', [['p', 'q', ['']]]),
        cls('a-6', [['p', 'q', ['', '']]]),
        cls('a-7', [['p', 'q', [`${SEPARATOR}`]]]),
        cls('a-8', [['p', `q${SEPARATOR}`]]),
        cls('a-9', [['q', 'v', ['p']]]),
        cls('m-1', [], { parse: { modifier: null } }),
        cls('m-2', [], { parse: { modifier: '' } }),
        cls('m-3', [], { parse: { root: `m${SEPARATOR}`, modifier: '' } }),
        cls('m-4', [], { parse: { root: 'm', modifier: SEPARATOR } }),
        cls('m-5', [], { parse: { negative: true } }),
    ].map((item, index) => ({
        ...item,
        properties: [
            [],
            [registration('--x', null)],
            [registration('--x', '')],
            [registration('--x', null, '')],
            [registration('--x', null), registration('--x', null)],
            [registration(`--x${SEPARATOR}`, null)],
            [registration('--x', SEPARATOR)],
        ][index % 7]!,
    }))
    const evidence = TailwindEvidence.make({
        ...base.evidence,
        catalogue: [...base.evidence.catalogue, ...classes],
    })
    const cells: [string, number][][] = [
        [],
        [['', 0]],
        [['a', 1]],
        [
            ['a', 1],
            ['', 0],
        ],
        [[`a${SEPARATOR}1`, 0]],
        [['a', 10]],
    ]
    const variables: string[][] = [
        [],
        [''],
        ['', ''],
        [`a${SEPARATOR}b`],
        ['a', 'b'],
        [SEPARATOR],
    ]
    const sketches = cells.flatMap((list, index) =>
        variables.map((names) => ({
            candidate: `s-${index}-${names.length}`,
            key: `key${index % 2}`,
            cells: index % 2 === 0 ? list : null,
            variables: names,
        }))
    )
    return { ...base, evidence, sketches: [...base.sketches, ...sketches] }
}

describe('Level 1 store form', () => {
    test('round-trips a record, keeps each repeated value once and writes canonical text', () => {
        const value = record()
        const text = LevelOneRecord.encode(value)
        assert.deepEqual(LevelOneRecord.decode(text), value)
        assert.deepEqual(LevelOneRecord.decodeVerified(text), value)
        assert.equal(LevelOneRecord.encodeTrusted(value), text)

        const catalogue = (JSON.parse(text) as Wire).value.evidence.catalogue
        const declarations = value.evidence.catalogue.flatMap((item) =>
            item.entries.flatMap((entry) => entry.declarations)
        )
        const distinct = new Set(
            declarations.map((item) => JSON.stringify(item))
        )
        assert.ok(distinct.size < declarations.length)
        assert.equal(catalogue.declarations.length, distinct.size)
        assert.equal(catalogue.rows.length, value.evidence.catalogue.length)
        // `[]` and the one registration list.
        assert.equal(catalogue.properties.length, 2)
        assert.ok(catalogue.candidates.length < value.evidence.catalogue.length)
    })

    test('a verified store read restores fast native default values without changing bytes', () => {
        const value = record()
        const defaults = Array.from(
            { length: 419 },
            (_, index) =>
                [
                    `--color-${String(index).padStart(3, '0')}`,
                    String(index),
                ] as const
        )
        const text = LevelOneRecord.encode({
            ...value,
            surface: {
                ...value.surface,
                defaults: defaults.map(([key]) => key),
                defaultValues: Object.fromEntries(defaults),
            },
        })
        const schema = new URL('../host/level_one_record.ts', import.meta.url)
        const probe = spawnSync(
            process.execPath,
            [
                '--allow-natives-syntax',
                '--conditions=@tailwind-x/source',
                '--input-type=module',
                '-e',
                `import assert from 'node:assert/strict'
            import fs from 'node:fs'
            import { LevelOneRecord } from ${JSON.stringify(schema.href)}
            const text = fs.readFileSync(0, 'utf8')
            const record = LevelOneRecord.decodeVerified(text)
            assert.equal(%HasFastProperties(record.surface.defaultValues), true, 'stored default values have fast properties')
            assert.equal(LevelOneRecord.encodeTrusted(record), text)`,
            ],
            { input: text, encoding: 'utf8' }
        )
        assert.equal(probe.status, 0, probe.stderr)
    })

    test('each table is the one JSON text gives, whatever its texts hold', () => {
        const value = lookalikes()
        const text = LevelOneRecord.encode(value)
        assert.deepEqual(LevelOneRecord.decode(text), value)
        const wire = (JSON.parse(text) as Wire).value
        const catalogue = value.evidence.catalogue
        assert.deepEqual(
            wire.evidence.catalogue.candidates,
            byJsonText(catalogue.flatMap((item) => item.candidate ?? []))
        )
        assert.deepEqual(
            wire.evidence.catalogue.declarations,
            byJsonText(
                catalogue.flatMap((item) =>
                    item.entries.flatMap((entry) => entry.declarations)
                )
            )
        )
        assert.deepEqual(
            wire.evidence.catalogue.properties,
            byJsonText(catalogue.map((item) => item.properties))
        )
        assert.deepEqual(
            wire.sketches.cells,
            byJsonText(
                value.sketches.flatMap((sketch) =>
                    sketch.cells === null ? [] : [sketch.cells]
                )
            )
        )
        assert.deepEqual(
            wire.sketches.variables,
            byJsonText(value.sketches.map((sketch) => sketch.variables))
        )
    })

    test('a read shares one object per stored value', () => {
        const decoded = LevelOneRecord.decodeVerified(
            LevelOneRecord.encode(record())
        )
        const byName = new Map(
            decoded.evidence.catalogue.map((item) => [item.name, item])
        )
        const width = (name: string) =>
            byName.get(name)!.entries[0]!.declarations[0]!
        assert.equal(width('w-full'), width('size-full'))
        assert.equal(
            byName.get('border')!.properties,
            byName.get('border-4')!.properties
        )
        assert.equal(
            byName.get('border-2')!.candidate,
            byName.get('border-4')!.candidate
        )
    })

    test('an index outside its table is a decode error, validated or not', () => {
        const wire = JSON.parse(LevelOneRecord.encode(record())) as Wire
        const rows = wire.value.evidence.catalogue.rows
        rows[0]![3] = wire.value.evidence.catalogue.candidates.length
        const text = JSON.stringify(wire)
        for (const decode of [
            LevelOneRecord.decode,
            LevelOneRecord.decodeVerified,
        ])
            assert.throws(
                () => decode(text),
                (error: unknown) =>
                    error instanceof RecordDecodeError &&
                    error.path === '$.value.evidence.catalogue.candidates'
            )
    })
})
