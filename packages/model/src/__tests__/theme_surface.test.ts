/**
 * The theme surface and token roots (keys-and-merging §5): how a namespace's tokens are projected, which keys
 * its classes have, and which roots a token of it reaches, all from recorded evidence.
 */
import { describe, expect, test } from 'vitest'
import type { ClassFact } from '../knowledge/class_facts.ts'
import type { RootNamespaceRecord } from '../knowledge/evidence.ts'
import { themeSurface } from '../knowledge/theme_surface.ts'
import { tokenCandidate, tokenRoots } from '../knowledge/token_roots.ts'
import { widestRoot } from '../knowledge/variable_probe.ts'

const group = (values: string[], modifiers: string[] = []) => ({
    values,
    modifiers,
})

const NAMESPACES: RootNamespaceRecord[] = [
    {
        root: 'bg',
        groups: [group(['--background-color', '--color'])],
        paired: true,
    },
    {
        root: 'text',
        groups: [group(['--text'], ['--leading']), group(['--color'])],
        paired: true,
    },
    { root: 'animate', groups: [group(['--animate'])], paired: true },
    {
        root: 'max-w',
        groups: [group(['--max-width', '--container', '--spacing'])],
        paired: true,
    },
    { root: 'leading', groups: [group(['--leading'])], paired: true },
]

const KEY_ROOTS = new Map<string, readonly string[]>([
    ['backgroundColor', ['bg']],
    ['color', ['text']],
    ['fontSize', ['text']],
    ['animation', ['animate']],
    ['maxWidth', ['max-w']],
    ['lineHeight', ['leading']],
])

const CLASS_KEYS = new Map<string, string | null>([
    ['bg-red-500', 'backgroundColor'],
    ['bg-brand', 'backgroundColor'],
    ['text-red-500', 'color'],
    ['text-brand', 'color'],
    ['text-sm', 'fontSize'],
    ['animate-spin', 'animation'],
    ['max-w-md', 'maxWidth'],
    ['leading-tight', 'lineHeight'],
])

describe('themeSurface', () => {
    const surface = themeSurface({
        prefix: null,
        namespaces: NAMESPACES,
        variantNamespaces: ['--breakpoint', '--container', '--breakpoint'],
        keyRoots: KEY_ROOTS,
        classKeys: CLASS_KEYS,
        theme: [
            { key: '--color-red-500', value: 'red', options: ['default'] },
            { key: '--color-brand', value: 'blue', options: ['inline'] },
            { key: '--breakpoint-md', value: '48rem', options: ['default'] },
            { key: '--text-sm', value: '0.875rem', options: ['default'] },
            {
                key: '--text-sm--line-height',
                value: '1.5',
                options: ['default'],
            },
            {
                key: '--animate-spin',
                value: 'spin 1s linear infinite',
                options: ['default'],
            },
            { key: '--container-md', value: '28rem', options: ['default'] },
            { key: '--leading-tight', value: '1.25', options: ['default'] },
        ],
    })
    const byName = new Map(
        surface.namespaces.map((entry) => [entry.namespace, entry])
    )

    test('a namespace a variant resolves in is build-static, even when a root requests it too', () => {
        expect(byName.get('--breakpoint')).toEqual({
            namespace: '--breakpoint',
            exposure: 'build-static',
            keys: [],
        })
        expect(byName.get('--container')).toEqual({
            namespace: '--container',
            exposure: 'build-static',
            keys: ['maxWidth'],
        })
    })

    test("an animation root's namespace is a resource; every other requested namespace is runtime", () => {
        expect(byName.get('--animate')).toEqual({
            namespace: '--animate',
            exposure: 'resource',
            keys: ['animation'],
        })
        expect(byName.get('--color')?.exposure).toBe('runtime')
    })

    test('keys are those of the classes the namespace makes: --color never takes the text root’s fontSize', () => {
        expect(byName.get('--color')?.keys).toEqual([
            'backgroundColor',
            'color',
        ])
        expect(byName.get('--text')?.keys).toEqual(['fontSize'])
        expect(byName.get('--leading')?.keys).toEqual(['lineHeight'])
    })

    test('a namespace without names takes the key of a root whose classes have one key', () => {
        expect(byName.get('--spacing')?.keys).toEqual(['maxWidth'])
        expect(byName.get('--background-color')?.keys).toEqual([
            'backgroundColor',
        ])
    })

    test('namespaces in UTF-8 order; defaults are the `@theme default` keys only', () => {
        expect(surface.namespaces.map((entry) => entry.namespace)).toEqual([
            '--animate',
            '--background-color',
            '--breakpoint',
            '--color',
            '--container',
            '--leading',
            '--max-width',
            '--spacing',
            '--text',
        ])
        expect(surface.defaults).not.toContain('--color-brand')
        expect(surface.defaults).toContain('--color-red-500')
        expect(surface.defaultValues['--color-red-500']).toBe('red')
        expect(surface.defaultValues['--color-brand']).toBeUndefined()
    })
})

describe('token roots', () => {
    test('the roots that request a namespace among their values, never by a modifier', () => {
        expect(tokenRoots(NAMESPACES, '--color')).toEqual(['bg', 'text'])
        expect(tokenRoots(NAMESPACES, '--leading')).toEqual(['leading'])
        expect(tokenRoots(NAMESPACES, '--nope')).toEqual([])
    })

    test('a token class keeps the theme prefix first', () => {
        expect(tokenCandidate(null, 'bg', 'brand')).toBe('bg-brand')
        expect(tokenCandidate('tw', 'bg', 'palette-brand-500')).toBe(
            'tw:bg-palette-brand-500'
        )
    })
})

describe('widestRoot', () => {
    const fact = (cells: string[]): ClassFact =>
        ({ cells: [{ target: '', cells }] }) as unknown as ClassFact

    test('roots that color different layers through their own helpers never cover each other', () => {
        expect(
            widestRoot([
                { root: 'inset-ring', fact: fact(['--tw-inset-ring-color']) },
                { root: 'ring', fact: fact(['--tw-ring-color']) },
                { root: 'shadow', fact: fact(['--tw-shadow-color']) },
            ])
        ).toBeNull()
    })

    test('the root whose cells contain every other’s is chosen', () => {
        expect(
            widestRoot([
                { root: 'px', fact: fact(['padding-left', 'padding-right']) },
                {
                    root: 'p',
                    fact: fact([
                        'padding-top',
                        'padding-right',
                        'padding-bottom',
                        'padding-left',
                    ]),
                },
            ])
        ).toBe('p')
    })
})
