/**
 * The editor gate (architecture I14) on both edges (the Tailwind 4.0.0 and 4.3.3 recordings of `record_fixtures.test.ts`),
 * for the reference entry (`@import "tailwindcss";`) and the token entry (`support/token_entry.ts`), documentation on
 * and `exactOptionalPropertyTypes` on:
 *
 * - per request, the types a fresh TS 6.0.2 checker creates stay at or under `GATE`, and so do tsgo's Types over the
 *   floor for each request's file;
 * - completion parity: a style object offers every key, every `$variant` and
 *   `utilities` (also while a key is typed, and inside a variant); each value offers every class of its key once,
 *   token classes included; `tokens.color.` offers the contract's names; a theme's values offer its leaves. On TS 6
 *   with `exactOptionalPropertyTypes` on and off, and on tsgo through its API.
 *
 * `TX_GATE_PRINT=1` prints the counts as a table; `TX_GATE_KEEP=<dir>` keeps the prepared projects.
 */
import {
    mkdirSync,
    mkdtempSync,
    realpathSync,
    rmSync,
    writeFileSync,
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { type CatalogueSummary, TX_KEY_NAMES } from '@tailwind-x/model'
import { afterAll, describe, expect, test } from 'vitest'
import { knownVariants, Typegen, type TypegenFile } from '../index.ts'
import {
    completions,
    type EditorProject,
    type EditorRequest,
    editorTypes,
    REFERENCE_REQUESTS,
    TOKEN_REQUESTS,
    tsgoTypes,
} from './support/editor.ts'
import {
    EDGES,
    type Edge,
    recordedAnswers,
    referenceTheme,
    summaryOf,
    tokenAnswers,
    tokenRecording,
    tokenTheme,
} from './support/fixtures.ts'
import { COLOR_PATHS, TOKEN_SOURCES } from './support/token_entry.ts'
import { facadeDeclarations, facadePaths } from './support/type_check.ts'
import { tsgoCompletions } from './support/tsgo_completions.ts'

type Kind = 'reference' | 'tokens'

interface Counts {
    readonly ts6: number
    readonly tsgo: number
}

/**
 * Per edge, entry and request: the TS 6 types and tsgo's Types over the floor a request may create at most, and
 * an earlier baseline's counts for the same request (`v1`), recorded against the facade's emitted declarations, as a
 * user reads them (counts do not move with load). No request may rise above the baseline. The 4.3.3 key and variant
 * requests include the classes Tailwind compiles and its list leaves out, without the variants that take no class, and with the modifier
 * forms of every root a modified class has (`ring-red-500/30`, where the root's first class `ring-0` takes none).
 */
const GATE: Readonly<
    Record<
        Edge,
        Record<
            Kind,
            Partial<Record<EditorRequest, Counts & { readonly v1: Counts }>>
        >
    >
> = {
    '4.0.0': {
        reference: {
            value: { ts6: 6444, tsgo: 6233, v1: { ts6: 6572, tsgo: 6328 } },
            key: { ts6: 22123, tsgo: 23680, v1: { ts6: 22382, tsgo: 23906 } },
            variant: {
                ts6: 22124,
                tsgo: 23680,
                v1: { ts6: 22383, tsgo: 23906 },
            },
            quickInfo: { ts6: 102, tsgo: 6233, v1: { ts6: 102, tsgo: 6328 } },
            diagnostics: {
                ts6: 6446,
                tsgo: 6233,
                v1: { ts6: 6574, tsgo: 6328 },
            },
        },
        tokens: {
            value: { ts6: 6945, tsgo: 6734, v1: { ts6: 7029, tsgo: 6785 } },
            key: { ts6: 23070, tsgo: 24627, v1: { ts6: 23262, tsgo: 24786 } },
            variant: {
                ts6: 23071,
                tsgo: 24627,
                v1: { ts6: 23263, tsgo: 24786 },
            },
            quickInfo: { ts6: 102, tsgo: 6734, v1: { ts6: 102, tsgo: 6785 } },
            diagnostics: {
                ts6: 6947,
                tsgo: 6734,
                v1: { ts6: 7031, tsgo: 6785 },
            },
            tokenPath: { ts6: 831, tsgo: 2897, v1: { ts6: 885, tsgo: 2933 } },
            tokenDiagnostics: {
                ts6: 2710,
                tsgo: 2847,
                v1: { ts6: 2738, tsgo: 2883 },
            },
            themeValues: {
                ts6: 1394,
                tsgo: 1063,
                v1: { ts6: 1432, tsgo: 1138 },
            },
        },
    },
    '4.3.3': {
        reference: {
            value: { ts6: 8665, tsgo: 8453, v1: { ts6: 9357, tsgo: 9113 } },
            key: { ts6: 34200, tsgo: 35760, v1: { ts6: 35628, tsgo: 37156 } },
            variant: {
                ts6: 34201,
                tsgo: 35760,
                v1: { ts6: 35629, tsgo: 37156 },
            },
            quickInfo: { ts6: 102, tsgo: 8453, v1: { ts6: 102, tsgo: 9113 } },
            diagnostics: {
                ts6: 8667,
                tsgo: 8453,
                v1: { ts6: 9359, tsgo: 9113 },
            },
        },
        tokens: {
            value: { ts6: 9226, tsgo: 9014, v1: { ts6: 9874, tsgo: 9630 } },
            key: { ts6: 35868, tsgo: 37428, v1: { ts6: 37228, tsgo: 38756 } },
            variant: {
                ts6: 35869,
                tsgo: 37428,
                v1: { ts6: 37229, tsgo: 38756 },
            },
            quickInfo: { ts6: 102, tsgo: 9014, v1: { ts6: 102, tsgo: 9630 } },
            diagnostics: {
                ts6: 9228,
                tsgo: 9014,
                v1: { ts6: 9876, tsgo: 9630 },
            },
            tokenPath: { ts6: 837, tsgo: 3160, v1: { ts6: 906, tsgo: 3236 } },
            tokenDiagnostics: {
                ts6: 2969,
                tsgo: 3110,
                v1: { ts6: 3020, tsgo: 3186 },
            },
            themeValues: {
                ts6: 1400,
                tsgo: 1073,
                v1: { ts6: 1451, tsgo: 1178 },
            },
        },
    },
}

const directories: string[] = []
afterAll(() => {
    for (const directory of directories)
        rmSync(directory, { recursive: true, force: true })
})

interface Prepared {
    readonly project: EditorProject
    readonly summary: CatalogueSummary
}

const prepared = new Map<string, Prepared>()

/** The entry `app` of one edge, prepared into a fresh project with the token entry's modules for `tokens`. */
function prepare(edge: Edge, kind: Kind): Prepared {
    const id = `${edge} ${kind}`
    const known = prepared.get(id)
    if (known) return known
    const typegen = new Typegen()
    const summary =
        kind === 'reference' ? summaryOf(edge) : tokenRecording(edge).summary
    const catalogue =
        kind === 'reference'
            ? typegen.catalogue(
                  summary,
                  recordedAnswers(edge),
                  referenceTheme(edge)
              )
            : typegen.catalogue(summary, tokenAnswers(edge), tokenTheme(edge))
    const files: TypegenFile[] = [
        ...catalogue.files,
        ...typegen.entries({
            defaultEntry: 'app',
            entries: [{ id: 'app', catalogue }],
        }),
    ]
    // TX_GATE_KEEP=<dir> keeps each prepared project there (`<edge>-<kind>`), for scripts/bench/editor_cost.mjs.
    const keep = process.env.TX_GATE_KEEP
    let root: string
    if (keep === undefined) {
        root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'tx-editor-')))
        directories.push(root)
    } else {
        root = path.join(keep, `${edge}-${kind}`)
        rmSync(root, { recursive: true, force: true })
        mkdirSync(root, { recursive: true })
    }
    const sources: Record<string, string> =
        kind === 'tokens' ? { ...TOKEN_SOURCES } : {}
    for (const [file, content] of [
        ...files.map(
            (generated) => [generated.path, generated.content] as const
        ),
        ...Object.entries(sources),
    ]) {
        mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
        writeFileSync(path.join(root, file), content)
    }
    const value = {
        project: {
            root,
            paths: facadePaths(facadeDeclarations()),
            binding: path.join(root, '.tx/env.d.ts'),
        },
        summary,
    }
    prepared.set(id, value)
    return value
}

const requestsOf = (kind: Kind): readonly EditorRequest[] =>
    kind === 'reference'
        ? REFERENCE_REQUESTS
        : [...REFERENCE_REQUESTS, ...TOKEN_REQUESTS]

const STYLE_KEYS = TX_KEY_NAMES.filter((key) => key !== 'utilities')

describe.each(EDGES)('Tailwind %s', (edge) => {
    describe.each(['reference', 'tokens'] as const)('the %s entry', (kind) => {
        test('each request creates no more checker types than its gate (obligation 3)', () => {
            const { project } = prepare(edge, kind)
            const rows: string[] = []
            const over: string[] = []
            const above: string[] = []
            const unanswered: string[] = []
            for (const request of requestsOf(kind)) {
                const ts6 = editorTypes(project, request)
                // A diagnostics request answers none; every other one answers something.
                const diagnostics = request.endsWith('iagnostics')
                if (diagnostics === ts6.answer.length > 0)
                    unanswered.push(`${request}: ${ts6.answer.join(' / ')}`)
                const tsgo = tsgoTypes(project, request)
                const gate = GATE[edge][kind][request]
                rows.push(
                    `| ${edge} | ${kind} | ${request} | ${ts6.types} | ${tsgo.types} | ${tsgo.floor} | ${tsgo.types - tsgo.floor} | ${gate === undefined ? '-' : `${gate.ts6} / ${gate.tsgo} | ${gate.v1.ts6} / ${gate.v1.tsgo}`} |`
                )
                if (gate === undefined)
                    over.push(`${request}: no gate recorded`)
                else {
                    if (ts6.types > gate.v1.ts6)
                        above.push(`${edge} ${kind} ${request} ts6`)
                    if (tsgo.types - tsgo.floor > gate.v1.tsgo)
                        above.push(`${edge} ${kind} ${request} tsgo`)
                    if (ts6.types > gate.ts6)
                        over.push(`${request}: TS 6 ${ts6.types} > ${gate.ts6}`)
                    if (tsgo.types - tsgo.floor > gate.tsgo)
                        over.push(
                            `${request}: tsgo ${tsgo.types - tsgo.floor} > ${gate.tsgo}`
                        )
                }
            }
            if (process.env.TX_GATE_PRINT === '1')
                process.stdout.write(`${rows.join('\n')}\n`)
            expect(unanswered).toEqual([])
            expect(over).toEqual([])
            expect(above).toEqual([])
        }, 600_000)

        test('completion parity on TS 6, exactOptionalPropertyTypes on and off (obligation 4)', () => {
            const { project, summary } = prepare(edge, kind)
            const classes = classesByKey(summary)
            const fields = [...STYLE_KEYS, 'utilities']
            const expectedKeys = [
                ...STYLE_KEYS,
                ...knownVariants(summary).map((variant) => variant.alias),
                'utilities',
            ].sort()
            const { source, keyPositions, valuePositions } =
                completionSource(fields)
            const missing: string[] = []
            for (const exact of [true, false]) {
                const lists = completions(
                    project,
                    source,
                    [...keyPositions, ...valuePositions],
                    exact
                )
                for (const [index, list] of lists
                    .slice(0, keyPositions.length)
                    .entries()) {
                    const offered = new Set(list)
                    for (const key of expectedKeys)
                        if (!offered.has(key))
                            missing.push(
                                `exact ${exact}, keys at ${index}: ${key} missing`
                            )
                    for (const name of list)
                        if (!expectedKeys.includes(name))
                            missing.push(
                                `exact ${exact}, keys at ${index}: ${name} extra`
                            )
                }
                for (const [index, field] of fields.entries()) {
                    const offered = lists[keyPositions.length + index]!
                    const counts = new Map<string, number>()
                    for (const name of offered)
                        counts.set(name, (counts.get(name) ?? 0) + 1)
                    for (const name of classes.get(field) ?? [])
                        if (counts.get(name) !== 1)
                            missing.push(
                                `exact ${exact}, ${field}: ${name} x${counts.get(name) ?? 0}`
                            )
                }
            }
            expect(missing.slice(0, 10)).toEqual([])
        }, 600_000)

        test('completion parity on tsgo: every key, every $variant and utilities; every value once', async () => {
            const { project, summary } = prepare(edge, kind)
            const classes = classesByKey(summary)
            const fields = [...STYLE_KEYS, 'utilities']
            const expectedKeys = [
                ...STYLE_KEYS,
                ...knownVariants(summary).map((variant) => variant.alias),
                'utilities',
            ].sort()
            const { source, keyPositions, valuePositions } =
                completionSource(fields)
            const lists = await tsgoCompletions(project, source, [
                ...keyPositions,
                ...valuePositions,
            ])
            const missing: string[] = []
            for (const [index, list] of lists
                .slice(0, keyPositions.length)
                .entries())
                if (list.toSorted().join(' ') !== expectedKeys.join(' '))
                    missing.push(
                        `keys at ${index}: ${list.length} of ${expectedKeys.length}`
                    )
            for (const [index, field] of fields.entries()) {
                const offered = lists[keyPositions.length + index]!
                for (const name of classes.get(field) ?? [])
                    if (offered.filter((item) => item === name).length !== 1)
                        missing.push(`${field}: ${name}`)
            }
            expect(missing.slice(0, 10)).toEqual([])
        }, 600_000)
    })

    test('the token entry: token classes under their keys, the contract names after tokens.color., a theme its leaves', () => {
        const { project } = prepare(edge, 'tokens')
        const fields = [...STYLE_KEYS, 'utilities']
        const { source, valuePositions } = completionSource(fields)
        const [background] = completions(
            project,
            source,
            [valuePositions[fields.indexOf('backgroundColor')]!],
            true
        )
        expect(background).toEqual(
            expect.arrayContaining(['bg-accent', 'bg-palette-brand-500'])
        )
        const firstSegments = [
            ...new Set(COLOR_PATHS.map((leaf) => leaf.split('.')[0]!)),
        ].sort()
        expect(editorTypes(project, 'tokenPath').answer.toSorted()).toEqual(
            firstSegments
        )
        expect(editorTypes(project, 'themeValues').answer.toSorted()).toEqual(
            firstSegments
        )
    }, 600_000)
})

/** Each key's classes from the summary's facts: what the host says, not what the renderer wrote. */
function classesByKey(
    summary: CatalogueSummary
): ReadonlyMap<string, readonly string[]> {
    const byKey = new Map<string, string[]>()
    for (const entry of summary.classes) {
        if (entry.key === null) continue
        const list = byKey.get(entry.key) ?? []
        list.push(entry.name)
        byKey.set(entry.key, list)
    }
    return byKey
}

/** One style per field with an empty value, an empty style, a style while `p` is typed, and an empty variant. */
function completionSource(fields: readonly string[]) {
    const source = [
        'import { tx } from "@tailwind-x/core";',
        `export const s = tx.style({ ${fields.map((field) => `${field}: ""`).join(', ')} })`,
        'export const t = tx.style({  })',
        'export const u = tx.style({\n    p\n})',
        'export const v = tx.style({ $hover: {  } })',
        '',
    ].join('\n')
    const keyPositions = [
        source.indexOf('tx.style({  })') + 11,
        source.indexOf('\n    p\n') + 6,
        source.indexOf('$hover: {  }') + 10,
    ]
    const valuePositions = fields.map(
        (field) => source.indexOf(` ${field}: ""`) + field.length + 4
    )
    return { source, keyPositions, valuePositions }
}
