/**
 * Token types over the recorded token entry (`support/token_entry.ts`) on both edges (Tailwind 4.0.0 and 4.3.3
 * recordings): which tokens each key takes (`TokenKeyTable`, the compiler's rule), the theme namespaces and their
 * capabilities, and the native surface, all from the composed state's `ThemeSurface`; and the generated declarations
 * type-checked against the facade.
 */
import { valueKindOf } from '@tailwind-x/compiler'
import type { ClassFact, ThemeSurface } from '@tailwind-x/model'
import { describe, expect, test } from 'vitest'
import {
    namespaceGroup,
    nativeNames,
    TokenKeyTable,
    Typegen,
} from '../index.ts'
import {
    EDGES,
    referenceTheme,
    tokenAnswers,
    tokenRecording,
    tokenTheme,
} from './support/fixtures.ts'
import { preparedTypes } from './support/prepared.ts'
import { COLOR_PATHS, TOKEN_SOURCES } from './support/token_entry.ts'
import { typeCheck } from './support/type_check.ts'

const fileOf = (
    files: readonly { path: string; content: string }[],
    suffix: string
) => files.find((file) => file.path.endsWith(suffix))!.content

const sorted = (values: readonly string[]) => [...values].sort()

describe('namespaceGroup', () => {
    test('a namespace as a contract group, the inverse of the compiler group rule', () => {
        expect(namespaceGroup('--color')).toBe('color')
        expect(namespaceGroup('--text-shadow')).toBe('textShadow')
        expect(namespaceGroup('--inset-shadow')).toBe('insetShadow')
        expect(namespaceGroup('--text-2xl')).toBeNull()
        expect(namespaceGroup('color')).toBeNull()
    })
})

describe.each(EDGES)('Tailwind %s', (edge) => {
    const recording = tokenRecording(edge)
    const table = () =>
        new TokenKeyTable(recording.summary, recording.projection.tokens)
    const keys = () => table().answer(tokenAnswers(edge).token)
    const groupsOf = (key: string) =>
        Object.fromEntries(
            (keys().get(key) ?? []).map((set) => [set.group, set.paths])
        )

    test(
        'the plan asks every token class, and the recording answered each',
        { timeout: 30_000 },
        () => {
            const probes = table().probes()
            expect(probes).toEqual(table().probes())
            expect(probes).toContain('bg-palette-brand-500')
            expect(
                probes.filter((candidate) => !(candidate in recording.tokens))
            ).toEqual([])
            const plan = new Typegen().plan(recording.summary, tokenTheme(edge))
            expect(plan).toEqual(expect.arrayContaining([...probes]))
        }
    )

    test('a key takes the tokens whose qualifying roots have a widest one, by the compiler rule', () => {
        expect(groupsOf('backgroundColor')).toEqual({
            color: sorted(COLOR_PATHS),
        })
        expect(groupsOf('color')).toEqual({ color: sorted(COLOR_PATHS) })
        // border-* contains border-x-*, …; divide-* styles the children, outside the key.
        expect(groupsOf('borderColor')).toEqual({ color: sorted(COLOR_PATHS) })
        expect(groupsOf('fontSize')).toEqual({ text: ['body'] })
        expect(groupsOf('animation')).toEqual({ animate: ['wiggle'] })
        // shadow-*, inset-shadow-*, ring-*, ... each write their own color variable: none covers another (TX1263).
        expect(groupsOf('boxShadow')).toEqual({ shadow: ['card'] })
        expect(groupsOf('padding')).toEqual({})
        expect(groupsOf('display')).toEqual({})
    })

    test('a token class Tailwind lacks, or one of another key, qualifies nothing', () => {
        const none = table().answer(() => null)
        expect(none.size).toBe(0)
        const recorded = recording.tokens
        // Only bg-* answers: the other color roots of backgroundColor are absent, so bg-* is the widest.
        const only = table().answer((candidate) =>
            candidate.startsWith('bg-') ? (recorded[candidate] ?? null) : null
        )
        expect([...only.keys()]).toEqual(['backgroundColor'])
    })

    test('theme namespaces and capabilities come from the surface, with the compiler value kinds', () => {
        const theme = fileOf(
            new Typegen().catalogue(
                recording.summary,
                tokenAnswers(edge),
                tokenTheme(edge)
            ).files,
            '/theme.d.ts'
        )
        // The namespaces are the capabilities' keys; no union of their names is rendered.
        expect(theme).not.toContain('GeneratedThemeNamespace =')
        const namespaces = theme
            .split('\n')
            .filter((line) => line.includes(': GeneratedCapability<'))
            .join('\n')
        for (const group of [
            '"color"',
            '"spacing"',
            '"text"',
            '"shadow"',
            '"breakpoint"',
            '"container"',
            '"animate"',
            '"font"',
            '"radius"',
        ])
            expect(namespaces).toContain(group)
        // Each capability is the surface's exposure and the compiler's value kind of the namespace's keys (I8).
        for (const namespace of recording.surface.namespaces) {
            const group = namespaceGroup(namespace.namespace)
            if (group === null) continue
            expect(theme).toContain(
                `  readonly ${JSON.stringify(group)}: GeneratedCapability<${JSON.stringify(namespace.exposure)}, ${JSON.stringify(valueKindOf(namespace.exposure, namespace.keys))}>;`
            )
        }
        expect(theme).toContain(
            '  readonly "text": GeneratedCapability<"runtime", "text">;'
        )
        expect(theme).toContain(
            '  readonly "breakpoint": GeneratedCapability<"build-static", "css-value">;'
        )
        expect(theme).toContain(
            '  readonly "animate": GeneratedCapability<"resource", "animation">;'
        )
        expect(theme).toMatch(
            /^export type GeneratedTokens\d+<Entry extends string \| ProjectEntry = string> = TxTokenRef<"animate", "wiggle", Entry>;$/mu
        )
    })

    test('the surface keys of a namespace are the keys of its own classes: colors are colors', () => {
        const kind = (name: string) => {
            const namespace = recording.surface.namespaces.find(
                (item) => item.namespace === name
            )!
            return valueKindOf(namespace.exposure, namespace.keys)
        }
        expect(kind('--color')).toBe('color')
        expect(kind('--text')).toBe('text')
        expect(kind('--font')).toBe('font-family')
        expect(kind('--shadow')).toBe('shadow')
        expect(kind('--ease')).toBe('easing')
    })

    test('the native surface: runtime namespaces with defaults, each name in its own namespace only', () => {
        const names = nativeNames(recording.surface)
        expect(names.get('color')).toContain('zinc-500')
        expect(names.get('spacing')).toBeUndefined()
        for (const excluded of ['animate', 'breakpoint', 'container'])
            expect(names.has(excluded)).toBe(false)
        expect(names.get('text')).toContain('xs')
        expect(
            names.get('text')!.some((name) => name.startsWith('shadow-'))
        ).toBe(false)
        expect(names.get('font')).toContain('sans')
        expect(
            names.get('font')!.some((name) => name.startsWith('weight-'))
        ).toBe(false)
        expect(names.get('text')!.some((name) => name.includes('--'))).toBe(
            false
        )
    })

    test('a project namespace the surface lists without defaults has no native property', () => {
        const surface: ThemeSurface = {
            prefix: null,
            namespaces: [
                { namespace: '--color', exposure: 'runtime', keys: ['color'] },
                { namespace: '--brand-tone', exposure: 'runtime', keys: [] },
            ],
            defaults: ['--color-red-500', '--color-red-500--note'],
            defaultValues: {
                '--color-red-500': 'red',
                '--color-red-500--note': '1',
            },
        }
        expect([...nativeNames(surface)]).toEqual([['color', ['red-500']]])
    })

    test('the reference entry: the surface without tokens, so no key takes a token', () => {
        const catalogue = new Typegen().catalogue(
            recording.summary,
            {
                key: () => null,
                admission: () => null,
                variable: () => null,
                token: (): ClassFact | null => null,
            },
            referenceTheme(edge)
        )
        expect(catalogue.properties.members).not.toContain('Theme.')
        expect(fileOf(catalogue.files, '/theme.d.ts')).not.toContain(
            'GeneratedTokens0'
        )
    })

    test('the catalogue id moves with the tokens and stays with equal inputs', () => {
        const typegen = new Typegen()
        const theme = tokenTheme(edge)
        expect(typegen.catalogueId(recording.summary, theme)).toBe(
            typegen.catalogueId(recording.summary, tokenTheme(edge))
        )
        expect(
            typegen.catalogueId(recording.summary, {
                ...theme,
                projection: { tokens: theme.projection.tokens.slice(1) },
            })
        ).not.toBe(typegen.catalogueId(recording.summary, theme))
    })
})

test('the token entry types: refs under keys, natives, capabilities, mode pairs by exposure (TypeScript)', () => {
    const style = `import { tx } from '@tailwind-x/core'
import { tokens } from './tokens.ts'
import { tx as admin } from '@tailwind-x/core/entries/admin'

export const card = tx.style({
    backgroundColor: tokens.color.palette.brand[950],
    padding: 'p-4',
    borderColor: [tokens.color.edge, 'hover:border-red-500'],
    boxShadow: tokens.shadow.card,
    $tablet: { fontSize: tokens.text.body },
})
export const native = tx.createTheme(
    tx.defineTokens({ color: { mute: tx.token() }, radius: { soft: tx.token() } }),
    (t) => ({ color: { mute: [t.native.color('zinc-200'), t.native.color('zinc-800')] }, radius: { soft: t.native.radius('lg') } }),
    { root: false }
)
// @ts-expect-error a color token under fontSize
tx.style({ fontSize: tokens.color.accent })
// @ts-expect-error a color token under boxShadow: each of its roots colors another layer
tx.style({ boxShadow: tokens.color.accent })
// @ts-expect-error the 4.3.3 entry's tokens are not the 4.0.0 entry's
admin.style({ backgroundColor: tokens.color.accent })
// @ts-expect-error a name Tailwind's theme does not declare
tx.createTheme(tx.defineTokens({ color: { a: tx.token() } }), (t) => ({ color: { a: t.native.color('nope-500') } }), { root: false })
// @ts-expect-error breakpoint is build-static: no native property
tx.createTheme(tx.defineTokens({ color: { b: tx.token() } }), (t) => ({ color: { b: t.native.breakpoint('md') } }), { root: false })
// @ts-expect-error a build-static namespace takes no mode pair
tx.createTheme(tx.defineTokens({ breakpoint: { wide: tx.token() } }), { breakpoint: { wide: ['80rem', '90rem'] } }, { root: false })
// @ts-expect-error an animation takes tx.css.animation() alone
tx.createTheme(tx.defineTokens({ animate: { spin2: tx.token() } }), { animate: { spin2: 'spin 1s linear infinite' } }, { root: false })
// @ts-expect-error a color takes no bare number
tx.createTheme(tx.defineTokens({ color: { c: tx.token() } }), { color: { c: 5 } }, { root: false })
// @ts-expect-error not a namespace of this Tailwind
tx.defineTokens({ colour: { d: tx.token() } })
`
    const { diagnostics } = typeCheck(preparedTypes('tokens'), {
        ...TOKEN_SOURCES,
        'src/style.ts': style,
    })
    expect(diagnostics).toEqual([])
}, 120_000)
