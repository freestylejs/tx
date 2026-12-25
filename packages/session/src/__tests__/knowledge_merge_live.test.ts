// oxlint-disable vitest/expect-expect -- check asserts diagnostics, both merges, linking and computed CSS.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import {
    ChromiumWitness,
    type Edge,
    edgeProject,
    tailwindBuild,
} from '@tailwind-x/testkit'
import { LinkedWriter } from '../packages/linked_writer.ts'
import { Session } from '../session.ts'
import { consumerProject, outcome } from './support/linked_packages.ts'

type Write = readonly [key: string, candidate: string]
interface Composition {
    readonly earlier: Write
    readonly later: Write
    readonly expected: string
}

const STOCK = '@import "tailwindcss";'
const EDGES: readonly Edge[] = ['4.0.0', '4.1.10', '4.2.4', '4.3.3', '4.3.5']
const CONFIG =
    'export default { entries: { app: { css: "./src/styles.css", include: ["./src/**/*.ts"] } } }'
const LIBRARY = '@acme/knowledge'
const PROPERTIES = ['font-size', 'line-height']
// The compiler's residual executor, loaded by path to keep typechecking inside this package.
const EXECUTOR = '../../../compiler/src/__tests__/support/execute.ts'

let browser: ChromiumWitness
beforeAll(async () => {
    browser = await ChromiumWitness.launch()
}, 60_000)
afterAll(async () => {
    await browser?.close()
})

const styleSource = ([key, candidate]: Write): string =>
    `tx.style({ ${key}: ${JSON.stringify(candidate)} })`

/** Both folds and actual runtime calls over the same original class strings. */
function sourceOf(cases: readonly Composition[]): string {
    const declarations = cases.map(
        ({ earlier, later }, i) =>
            `const a${i} = ${styleSource(earlier)}\nconst b${i} = ${styleSource(later)}`
    )
    const fixed = cases.map((_, i) => `tx.className(a${i}, b${i})`)
    const dynamic = cases.map((_, i) => `tx.className(a${i}, on && b${i})`)
    return [
        'import { tx } from "@tailwind-x/core"',
        ...declarations,
        `export const fixed = [${fixed.join(', ')}]`,
        `export const live = (on) => [${dynamic.join(', ')}]`,
    ].join('\n')
}

async function check(
    edge: Edge,
    css: string,
    cases: readonly Composition[],
    properties = PROPERTIES,
    writingModes = ['horizontal-tb ltr']
): Promise<void> {
    const source = sourceOf(cases)
    const root = edgeProject(edge, {
        'tx.config.ts': CONFIG,
        'src/styles.css': css,
        'src/app.ts': source,
    })
    const session = await Session.start({
        root,
        css: 'served',
        store: 'bypass',
    })
    try {
        const revision = await session.build()
        expect(revision.diagnostics.filter((d) => d.code !== 'TX1213')).toEqual(
            []
        )
        await session.commit(revision)
        const [entry] = [...revision.entries.keys()]
        if (entry === undefined) throw new Error('missing entry')
        const transformed = session.transform(
            path.join(root, 'src/app.ts'),
            source
        )
        if (transformed === undefined || transformed === null)
            throw new Error('missing residual')
        const { execute } = (await import(EXECUTOR)) as {
            execute(text: string): Readonly<Record<string, unknown>>
        }
        const result = execute(transformed.code)
        const expected = cases.map((item) => item.expected)
        if (typeof result.live !== 'function')
            throw new Error('missing dynamic residual')
        const dynamic: unknown = result.live(true)
        expect(result.fixed).toEqual(expected)
        expect(dynamic).toEqual(expected)

        const packaged = await session.packageSource(entry, {
            name: LIBRARY,
            version: '1.0.0',
        })
        const linked = new LinkedWriter().write(packaged)
        const consumerRoot = consumerProject(
            edge,
            [
                {
                    name: LIBRARY,
                    index: linked.index,
                    files: linked.files,
                },
            ],
            {
                'src/app.ts': `import { fixed, live } from "${LIBRARY}"\nexport const app = [fixed, live(true)]`,
                [`node_modules/${LIBRARY}/index.js`]: transformed.code,
            },
            { css }
        )
        const consumer = await outcome(consumerRoot)
        const unexpected = consumer.codes.filter((code) => code !== 'TX1213')
        expect({
            codes: unexpected,
            messages: unexpected.length ? consumer.messages : '',
        }).toEqual({ codes: [], messages: '' })
        expect(consumer.files.some((file) => file.endsWith(linked.index))).toBe(
            true
        )
        // A linked package ships precompiled JavaScript; the consumer verifies its shard
        // and builds CSS for it. Execute the actual installed package module as well.
        const shipped = execute(
            readFileSync(
                path.join(consumerRoot, 'node_modules', LIBRARY, 'index.js'),
                'utf8'
            )
        )
        expect(shipped.fixed).toEqual(expected)
        if (typeof shipped.live !== 'function')
            throw new Error('missing linked dynamic residual')
        const linkedDynamic: unknown = shipped.live(true)
        expect(linkedDynamic).toEqual(expected)

        const elements = expected.flatMap((className, i) =>
            writingModes.map((mode, j) => {
                const [writingMode, direction] = mode.split(' ')
                return {
                    id: `w${i}-${j}`,
                    className,
                    style: {
                        'writing-mode': writingMode ?? '',
                        direction: direction ?? '',
                    },
                }
            })
        )
        // The oracle compiles the normative surviving classes, not the raw input pair.
        const oracle = await tailwindBuild(
            edge,
            css,
            expected.flatMap((value) => value.split(' '))
        )
        const body = elements
            .map(
                ({ id, className, style }) =>
                    `<div id="${id}" class="${className.replaceAll('&', '&amp;').replaceAll('"', '&quot;')}" style="${Object.entries(
                        style
                    )
                        .map(([key, value]) => `${key}: ${value}`)
                        .join('; ')}"><svg id="${id}-child"></svg>x</div>`
            )
            .join('')
        const computed = async (stylesheet: string) =>
            (
                await browser.page(
                    { stylesheets: [stylesheet], body },
                    properties
                )
            ).styles
        const expectedStyles = await computed(oracle)
        expect(await computed(session.css())).toEqual(expectedStyles)
        expect(await computed(consumer.css)).toEqual(expectedStyles)
    } finally {
        await session.dispose()
    }
}

describe('modifier keys follow valid unmodified CSS', () => {
    test.each(EDGES)(
        'arbitrary and finite bases on Tailwind %s',
        async (edge) => {
            await check(edge, STOCK, [
                {
                    earlier: ['fontSize', 'text-sm'],
                    later: ['fontSize', 'text-[13px]/6'],
                    expected: 'text-[13px]/6',
                },
                {
                    earlier: ['fontSize', 'text-[13px]'],
                    later: ['fontSize', 'text-[length:13px]/6'],
                    expected: 'text-[length:13px]/6',
                },
                {
                    earlier: ['fontSize', 'text-lg'],
                    later: ['fontSize', 'text-[21px]/[1.25]'],
                    expected: 'text-[21px]/[1.25]',
                },
                {
                    earlier: ['fontSize', 'text-[13px]/6!'],
                    later: ['fontSize', 'text-sm/6'],
                    expected: 'text-sm/6',
                },
                {
                    earlier: ['fontSize', 'text-[13px]'],
                    later: ['fontSize', '!text-[13px]/6'],
                    expected: '!text-[13px]/6',
                },
            ])
        },
        180_000
    )

    test('a prefixed arbitrary base is resolved in its project', async () => {
        await check('4.3.5', '@import "tailwindcss" prefix(tw);', [
            {
                earlier: ['fontSize', 'tw:text-sm'],
                later: ['fontSize', 'tw:text-[13px]/6'],
                expected: 'tw:text-[13px]/6',
            },
        ])
    }, 180_000)
})

const MODES = [
    'horizontal-tb ltr',
    'horizontal-tb rtl',
    'vertical-rl ltr',
    'vertical-rl rtl',
    'vertical-lr ltr',
    'vertical-lr rtl',
]

describe('physical declaration writes', () => {
    test.each(['4.0.0', '4.3.5'] as const)(
        'logical dimensions and reset longhands on Tailwind %s',
        async (edge) => {
            const sizes: Composition[] = []
            for (const [prefix, keyPrefix] of [
                ['', ''],
                ['min-', 'min'],
                ['max-', 'max'],
            ] as const) {
                for (const [axis, physical, dimension] of [
                    ['inline', 'width', 'w'],
                    ['block', 'height', 'h'],
                ] as const) {
                    const logicalKey = keyPrefix
                        ? keyPrefix +
                          (axis === 'inline' ? 'InlineSize' : 'BlockSize')
                        : axis + 'Size'
                    const physicalKey = keyPrefix
                        ? keyPrefix +
                          (physical === 'width' ? 'Width' : 'Height')
                        : physical
                    sizes.push({
                        earlier: [logicalKey, `[${prefix}${axis}-size:2rem]!`],
                        later: [physicalKey, `${prefix}${dimension}-16`],
                        expected: `${prefix}${dimension}-16`,
                    })
                }
            }
            await check(
                edge,
                STOCK + '\n@utility reset-font { font: 12px sans-serif; }',
                [
                    ...sizes,
                    {
                        earlier: ['fontVariantNumeric', 'tabular-nums!'],
                        later: ['font', 'reset-font'],
                        expected: 'reset-font',
                    },
                    {
                        earlier: [
                            'fontVariantCaps',
                            '[font-variant-caps:small-caps]!',
                        ],
                        later: ['fontVariant', '[font-variant:normal]'],
                        expected: '[font-variant:normal]',
                    },
                    {
                        earlier: [
                            'borderImageSource',
                            '[border-image-source:linear-gradient(red,blue)]!',
                        ],
                        later: ['border', '[border:1px_solid_black]'],
                        expected: '[border:1px_solid_black]',
                    },
                    {
                        earlier: ['inlineSize', '[inline-size:2rem]!'],
                        later: ['maxWidth', 'max-w-16'],
                        expected: '[inline-size:2rem]! max-w-16',
                    },
                    {
                        earlier: [
                            'borderImageSource',
                            '[border-image-source:linear-gradient(red,blue)]!',
                        ],
                        later: ['borderWidth', 'border-2'],
                        expected:
                            '[border-image-source:linear-gradient(red,blue)]! border-2',
                    },
                ],
                [
                    'width',
                    'height',
                    'min-width',
                    'min-height',
                    'max-width',
                    'max-height',
                    'font-variant-numeric',
                    'font-variant-caps',
                    'border-image-source',
                ],
                MODES
            )
        },
        180_000
    )
})

describe('linked declarations have physical footprints', () => {
    test.each(['4.0.0', '4.3.5'] as const)(
        'logical size and reset links on Tailwind %s',
        async (edge) => {
            await check(
                edge,
                STOCK +
                    `
@utility card-inline { --card-inline: 2rem; inline-size: var(--card-inline); }
@utility card-block { --card-block: 2rem; block-size: var(--card-block); }
@utility card-min-inline { --card-min-inline: 2rem; min-inline-size: var(--card-min-inline); }
@utility card-max-block { --card-max-block: 2rem; max-block-size: var(--card-max-block); }
@utility card-width { --card-width: 2rem; width: var(--card-width); }
@utility card-font-variant { --card-font-variant: small-caps; font-variant: var(--card-font-variant); }
@utility card-font { --card-font: 12px sans-serif; font: var(--card-font); }
@utility card-border { --card-border: 1px solid black; border: var(--card-border); }
`,
                [
                    {
                        earlier: ['inlineSize', 'card-inline!'],
                        later: ['width', 'w-16'],
                        expected: 'w-16',
                    },
                    {
                        earlier: ['width', 'w-16!'],
                        later: ['inlineSize', 'card-inline'],
                        expected: 'card-inline',
                    },
                    {
                        earlier: ['blockSize', 'card-block!'],
                        later: ['height', 'h-16'],
                        expected: 'h-16',
                    },
                    {
                        earlier: ['minInlineSize', 'card-min-inline!'],
                        later: ['minWidth', 'min-w-16'],
                        expected: 'min-w-16',
                    },
                    {
                        earlier: ['maxBlockSize', 'card-max-block!'],
                        later: ['maxHeight', 'max-h-16'],
                        expected: 'max-h-16',
                    },
                    {
                        earlier: ['fontVariant', 'card-font-variant!'],
                        later: [
                            'fontVariantCaps',
                            '[font-variant-caps:normal]',
                        ],
                        expected: '[font-variant-caps:normal]',
                    },
                    {
                        earlier: ['font', 'card-font!'],
                        later: [
                            'fontVariantNumeric',
                            '[font-variant-numeric:tabular-nums]',
                        ],
                        expected: '[font-variant-numeric:tabular-nums]',
                    },
                    {
                        earlier: ['font', 'card-font!'],
                        later: ['fontVariantNumeric', 'tabular-nums'],
                        expected: 'card-font! tabular-nums',
                    },
                    {
                        earlier: ['border', 'card-border!'],
                        later: [
                            'borderImageSource',
                            '[border-image-source:linear-gradient(red,blue)]',
                        ],
                        expected:
                            '[border-image-source:linear-gradient(red,blue)]',
                    },
                    {
                        earlier: [
                            'fontVariantCaps',
                            '[font-variant-caps:small-caps]!',
                        ],
                        later: ['font', 'card-font'],
                        expected: 'card-font',
                    },
                    {
                        earlier: ['inlineSize', 'card-inline'],
                        later: ['maxWidth', 'max-w-16'],
                        expected: 'card-inline max-w-16',
                    },
                    {
                        earlier: ['inlineSize', 'card-inline'],
                        later: ['blockSize', 'card-block'],
                        expected: 'card-inline card-block',
                    },
                    {
                        earlier: ['inlineSize', 'card-inline'],
                        later: ['width', 'card-width'],
                        expected: 'card-inline card-width',
                    },
                ],
                [
                    'width',
                    'height',
                    'min-width',
                    'min-height',
                    'max-width',
                    'max-height',
                    'font-variant-caps',
                    'font-variant-numeric',
                    'border-image-source',
                ],
                MODES
            )
        },
        180_000
    )
})

describe('every selector subject is retained', () => {
    test.each(['4.0.0', '4.3.5'] as const)(
        'mixed and child-only utilities on Tailwind %s',
        async (edge) => {
            await check(
                edge,
                STOCK +
                    `
@utility partial { &, & > svg { padding: 4px; } }
@utility reverse-subject { & > svg, & { padding: 4px; } }
@utility functional-subject { :is(&, & > svg) { padding: 4px; } }
@utility nested-subject { &, & > svg { &:hover { padding: 4px; } } }
@utility child-pad { & > svg { padding: 4px; } }
`,
                [
                    {
                        earlier: ['padding', 'partial'],
                        later: ['padding', 'p-8'],
                        expected: 'p-8',
                    },
                    {
                        earlier: ['padding', 'reverse-subject'],
                        later: ['padding', 'p-8'],
                        expected: 'p-8',
                    },
                    {
                        earlier: ['padding', 'functional-subject'],
                        later: ['padding', 'p-8'],
                        expected: 'p-8',
                    },
                    {
                        earlier: ['padding', 'nested-subject'],
                        later: ['padding', 'p-8'],
                        expected: 'p-8',
                    },
                    {
                        earlier: ['padding', 'child-pad'],
                        later: ['padding', 'p-8'],
                        expected: 'child-pad p-8',
                    },
                ],
                ['padding-top', 'padding-left']
            )
        },
        180_000
    )
})

describe('narrowing follows the priority of emitted declarations', () => {
    test.each(['4.0.0', '4.3.5'] as const)(
        'global importance on Tailwind %s',
        async (edge) => {
            await check(
                edge,
                '@import "tailwindcss" important;',
                [
                    {
                        earlier: ['placeItems', 'place-items-center!'],
                        later: ['alignItems', 'items-start'],
                        expected: 'place-items-center! items-start',
                    },
                    {
                        earlier: ['placeItems', 'place-items-end'],
                        later: ['alignItems', 'items-center!'],
                        expected: 'place-items-end items-center!',
                    },
                    {
                        earlier: ['placeItems', 'place-items-center!'],
                        later: ['placeItems', 'place-items-start'],
                        expected: 'place-items-start',
                    },
                ],
                ['align-items', 'justify-items']
            )
        },
        180_000
    )

    test.each(['4.0.0', '4.3.5'] as const)(
        'literal, explicit, and mixed importance on Tailwind %s',
        async (edge) => {
            await check(
                edge,
                STOCK +
                    `
@utility place-hard { place-items: center !important; }
@utility mixed-priority { align-items: center !important; justify-items: center; }
`,
                [
                    {
                        earlier: ['placeItems', 'place-hard'],
                        later: ['alignItems', 'items-start'],
                        expected: 'items-start',
                    },
                    {
                        earlier: ['placeItems', 'place-hard'],
                        later: ['alignItems', 'items-start!'],
                        expected: 'place-hard items-start!',
                    },
                    {
                        earlier: ['placeItems', 'place-items-center!'],
                        later: ['alignItems', 'items-start'],
                        expected: 'items-start',
                    },
                    {
                        earlier: ['placeItems', 'place-items-center'],
                        later: ['alignItems', 'items-start!'],
                        expected: 'place-items-center items-start!',
                    },
                    {
                        earlier: ['placeItems', 'mixed-priority'],
                        later: ['alignItems', 'items-start!'],
                        expected: 'items-start!',
                    },
                    {
                        earlier: ['placeItems', 'mixed-priority'],
                        later: ['alignItems', 'items-start'],
                        expected: 'items-start',
                    },
                    {
                        earlier: ['placeItems', 'mixed-priority!'],
                        later: ['alignItems', 'items-start!'],
                        expected: 'mixed-priority! items-start!',
                    },
                ],
                ['align-items', 'justify-items']
            )
        },
        180_000
    )
})
