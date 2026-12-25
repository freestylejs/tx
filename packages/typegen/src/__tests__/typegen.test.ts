/**
 * Typegen over the recorded summaries (Tailwind 4.0.0 and 4.3.3 recordings): the plan, the catalogue layer (keys,
 * forms, variants, ids, options) and the entry layer (`schema.d.ts`, `entries.d.ts`, `env.d.ts`). Rendering is pure
 * and deterministic.
 */
import { describe, expect, test } from 'vitest'
import {
    DynamicKeyTable,
    GENERATED_BANNER,
    knownVariants,
    Typegen,
} from '../index.ts'
import {
    EDGES,
    recordedAnswers,
    recordedKeys,
    recordedVariables,
    referenceTheme,
    summaryOf,
} from './support/fixtures.ts'

function catalogueOf(edge: (typeof EDGES)[number], typegen = new Typegen()) {
    return typegen.catalogue(
        summaryOf(edge),
        recordedAnswers(edge),
        referenceTheme(edge)
    )
}

function fileOf(
    files: readonly { path: string; content: string }[],
    suffix: string
): string {
    const file = files.find((item) => item.path.endsWith(suffix))
    if (!file)
        throw new Error(
            `no file ends with ${suffix}: ${files.map((item) => item.path).join(', ')}`
        )
    return file.content
}

/** The right-hand side of `export type <name> = …;` in a keys file. */
function alias(keys: string, name: string): string {
    const line = keys
        .split('\n')
        .find((item) => item.startsWith(`export type ${name} = `))
    return line?.slice(`export type ${name} = `.length) ?? ''
}

describe.each(EDGES)('Tailwind %s', (edge) => {
    test('the plan is deterministic and every probe was recorded', () => {
        const plan = new Typegen().plan(summaryOf(edge), referenceTheme(edge))
        expect(
            new Typegen().plan(summaryOf(edge), referenceTheme(edge))
        ).toEqual(plan)
        const recorded = recordedKeys(edge)
        expect(plan.filter((candidate) => !(candidate in recorded))).toEqual([])
        expect(plan.length).toBeGreaterThan(100)
    })

    test('the catalogue layer: forms, keys and properties under types/catalogue/<id>/, each with the banner', () => {
        const catalogue = catalogueOf(edge)
        expect(catalogue.id).toMatch(/^[0-9a-f]{16}$/u)
        expect(catalogue.files.map((file) => file.path)).toEqual([
            `.tx/types/catalogue/${catalogue.id}/forms.d.ts`,
            `.tx/types/catalogue/${catalogue.id}/keys.d.ts`,
            `.tx/types/catalogue/${catalogue.id}/properties.d.ts`,
            `.tx/types/catalogue/${catalogue.id}/contracts.d.ts`,
            `.tx/types/catalogue/${catalogue.id}/theme.d.ts`,
        ])
        expect(
            catalogue.files.every((file) =>
                file.content.startsWith(`${GENERATED_BANNER}\n`)
            )
        ).toBe(true)
        expect(catalogueOf(edge)).toEqual(catalogue)
    })

    test('keys hold their catalogue classes and their forms by root', () => {
        const keys = fileOf(catalogueOf(edge).files, '/keys.d.ts')
        expect(alias(keys, 'FontSize')).toContain('"text-sm"')
        expect(alias(keys, 'FontSizeForms')).toContain(
            '`${"text"}-${string}/${string}` & TxForm'
        )
        expect(alias(keys, 'ZIndexForms')).toContain(
            '`${"-z" | "z"}-${number}` & TxForm'
        )
        expect(alias(keys, 'WidthForms')).toContain(
            '-${number}/${number}` & TxForm'
        )
        expect(alias(keys, 'PaddingForms')).toContain(
            'TxPropertyForm<"padding" |'
        )
        expect(alias(keys, 'Display')).toContain('"flex"')
        expect(alias(keys, 'Padding')).toMatch(/\$\{TxValueSet\d+\}/u)
    })

    test('DynamicKeys: the keys whose recorded variable probe qualifies a root; their refs and members by key', () => {
        const properties = fileOf(catalogueOf(edge).files, '/properties.d.ts')
        const dynamic = properties
            .split('\n')
            .find((line) =>
                line.startsWith('export type GeneratedDynamicKeys = ')
            )
        expect(dynamic).toContain('"width"')
        expect(dynamic).toContain('"padding"')
        expect(dynamic).toContain('"color"')
        // text-(--…) is a colour and display has no functional root: neither takes a variable.
        expect(dynamic).not.toContain('"fontSize"')
        expect(dynamic).not.toContain('"display"')
        const members = catalogueOf(edge).properties.members
        const padding = members
            .split('\n')
            .find((line) => line.startsWith('  readonly "padding"?:'))
        expect(padding).toContain('TxRawCandidate<string, Entry>')
        expect(padding).toContain('TxVariableRef<"padding", Entry>')
        expect(padding).toMatch(
            /TxMemberRef<[^>]*"paddingInline"[^>]*, TxVariableRef<"padding", Entry>>/u
        )
        const display = members
            .split('\n')
            .find((line) => line.startsWith('  readonly "display"?:'))
        expect(display).not.toContain('TxVariableRef')
    })

    test('DynamicKeys: a key whose qualifying roots have no widest one is not offered (TX1204 at build)', () => {
        const recorded = recordedVariables(edge)
        const only =
            (...candidates: string[]) =>
            (candidate: string) =>
                candidates.includes(candidate)
                    ? (recorded[candidate] ?? null)
                    : null
        const table = new DynamicKeyTable(summaryOf(edge))
        // top-* and left-* each set one side of inset: neither covers the other, so no root is the widest.
        expect(
            table.answer(only('top-(--tx-probe)', 'left-(--tx-probe)'))
        ).toEqual([])
        expect(table.answer(only('top-(--tx-probe)'))).toEqual(['inset'])
        // inset-* sets every side, so it covers both.
        expect(
            table.answer(
                only(
                    'inset-(--tx-probe)',
                    'top-(--tx-probe)',
                    'left-(--tx-probe)'
                )
            )
        ).toEqual(['inset'])
    })

    test('known variants: static names and named values under their alias, never a bare functional name', () => {
        const variants = new Map(
            knownVariants(summaryOf(edge)).map((item) => [
                item.alias,
                item.segment,
            ])
        )
        expect(variants.get('$hover')).toBe('hover')
        expect(variants.get('$focusVisible')).toBe('focus-visible')
        expect(variants.get('$md')).toBe('md')
        expect(variants.get('$groupHover')).toBe('group-hover')
        expect(variants.get(edge === '4.3.3' ? '$atMd' : '$hover')).toBe(
            edge === '4.3.3' ? '@md' : 'hover'
        )
        expect(variants.get('$ariaChecked')).toBe('aria-checked')
        expect(
            [...variants.keys()].filter((name) =>
                ['$aria', '$group', '$data', '$supports'].includes(name)
            )
        ).toEqual([])
        const properties = fileOf(catalogueOf(edge).files, '/properties.d.ts')
        expect(properties).toContain(
            '  readonly "$focusVisible": GeneratedSelfVariant;'
        )
        // A variant whose CSS styles another element names its selector: no Style Contract value takes it.
        expect(properties).toContain(
            '  readonly "$placeholder": GeneratedOtherVariant<"&::placeholder">;'
        )
    })
})

describe('options', () => {
    test('another option renders another catalogue id; splitByDomain writes one keys file per domain', () => {
        const plain = catalogueOf('4.3.3')
        const split = catalogueOf('4.3.3', new Typegen({ splitByDomain: true }))
        expect(split.id).not.toBe(plain.id)
        expect(split.files.map((file) => file.path.split('/').at(-1))).toEqual([
            'forms.d.ts',
            'keys-layout.d.ts',
            'keys-misc.d.ts',
            'keys-spacing.d.ts',
            'keys-typography.d.ts',
            'properties.d.ts',
            'contracts.d.ts',
            'theme.d.ts',
        ])
        expect(split.properties.imports).toContainEqual({
            name: 'KeysSpacing',
            file: 'keys-spacing.d.ts',
        })
        expect(split.properties.members).toContain('KeysSpacing.Padding |')
    })

    test('documentation off writes no doc comments; arbitrary off writes no arbitrary forms', () => {
        const bare = catalogueOf(
            '4.0.0',
            new Typegen({ documentation: false, arbitrary: false })
        )
        const properties = fileOf(bare.files, '/properties.d.ts')
        expect(
            properties.split('\n').filter((line) => line.startsWith('/**'))
                .length
        ).toBeLessThanOrEqual(1)
        expect(fileOf(bare.files, '/keys.d.ts')).not.toContain(
            'TxArbitraryForm |'
        )
        expect(bare.properties.members).not.toContain('/**')
        expect(catalogueOf('4.0.0').properties.members).toContain(
            ' * `accentColor`: the CSS property `accent-color`.'
        )
    })

    test('a custom output root', () => {
        const typegen = new Typegen({ output: './types-out/' })
        expect(
            typegen.catalogue(
                summaryOf('4.0.0'),
                recordedAnswers('4.0.0'),
                referenceTheme('4.0.0')
            ).files[0]!.path
        ).toMatch(/^types-out\/types\/catalogue\//u)
    })
})

describe('the entry layer', () => {
    const typegen = new Typegen()
    const app = catalogueOf('4.3.3')
    const admin = catalogueOf('4.0.0')
    const files = typegen.entries({
        defaultEntry: 'app',
        origin: '@acme/web@1.0.0',
        entries: [
            { id: 'app', catalogue: app },
            { id: 'admin', catalogue: admin },
        ],
    })

    test('one schema per entry, entries.d.ts and env.d.ts', () => {
        expect(files.map((file) => file.path)).toEqual([
            '.tx/types/admin/schema.d.ts',
            '.tx/types/app/schema.d.ts',
            '.tx/types/entries.d.ts',
            '.tx/env.d.ts',
        ])
        expect(fileOf(files, 'app/schema.d.ts')).toContain(
            `from "../catalogue/${app.id}/properties.js";`
        )
        expect(fileOf(files, 'admin/schema.d.ts')).toContain(
            `from "../catalogue/${admin.id}/properties.js";`
        )
        const schema = fileOf(files, 'app/schema.d.ts')
        expect(schema).toContain(`from "../catalogue/${app.id}/theme.js";`)
        expect(schema).toContain(
            '  readonly ThemeNamespaceCapabilities: GeneratedThemeNamespaceCapabilities;'
        )
        expect(schema).toContain(
            'type Entry = import("@tailwind-x/core/internal").TxEntrySlot<"app">;'
        )
        expect(schema).toContain('export interface GeneratedStyleProperties {')
        expect(schema).toContain(
            '  readonly NativeSurface: GeneratedNativeSurface<Entry>;'
        )
        expect(schema).toContain(app.properties.members)
        expect(schema).toContain(
            `import type * as Keys from "../catalogue/${app.id}/keys.js";`
        )
    })

    test('an entry this render does not cover keeps its schema: none is written, env.d.ts still names it', () => {
        const partial = typegen.entries({
            defaultEntry: 'app',
            entries: [
                { id: 'app', catalogue: app },
                { id: 'admin', catalogue: null },
            ],
        })
        expect(partial.map((file) => file.path)).toEqual([
            '.tx/types/app/schema.d.ts',
            '.tx/types/entries.d.ts',
            '.tx/env.d.ts',
        ])
        expect(fileOf(partial, 'env.d.ts')).toContain(
            '    readonly "admin": import("./types/admin/schema.js").GeneratedSchema;'
        )
    })

    test('env.d.ts names the default entry, its origin and every entry', () => {
        expect(fileOf(files, 'env.d.ts')).toBe(
            [
                GENERATED_BANNER,
                '/// <reference path="./types/entries.d.ts" />',
                'declare module "@tailwind-x/core/internal" {',
                '  interface Project {',
                '    readonly schema: import("./types/app/schema.js").GeneratedSchema;',
                '    readonly entryId: "app";',
                '    readonly origin: "@acme/web@1.0.0";',
                '  }',
                '  interface ProjectEntries {',
                '    readonly "admin": import("./types/admin/schema.js").GeneratedSchema;',
                '    readonly "app": import("./types/app/schema.js").GeneratedSchema;',
                '  }',
                '}',
                'export {};',
                '',
            ].join('\n')
        )
    })

    test('without the default entry, env.d.ts leaves tailwind-x unprepared; without an origin it writes none', () => {
        const only = typegen.entries({
            defaultEntry: 'app',
            entries: [{ id: 'admin', catalogue: admin }],
        })
        const env = fileOf(only, 'env.d.ts')
        expect(env).not.toContain('interface Project {')
        expect(env).toContain(
            '    readonly "admin": import("./types/admin/schema.js").GeneratedSchema;'
        )
        const plain = typegen.entries({
            defaultEntry: 'app',
            entries: [{ id: 'app', catalogue: app }],
        })
        expect(fileOf(plain, 'env.d.ts')).not.toContain('origin')
    })

    test('entries.d.ts declares each @tailwind-x/core/entries/<id> module', () => {
        const entries = fileOf(files, 'types/entries.d.ts')
        expect(entries).toContain(
            'declare module "@tailwind-x/core/entries/admin" {'
        )
        expect(entries).toContain(
            '    import("@tailwind-x/core/internal").TxEntrySlot<"app">'
        )
    })
})
