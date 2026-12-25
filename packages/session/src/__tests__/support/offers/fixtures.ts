/**
 * The entries the offered = accepted harness runs: each is a project (its stylesheet, plugins and sources), what the
 * oracle has to know about it (the words only its own utilities accept, and for tokens the theme they stand for), and
 * its hand-written anchors.
 */
import {
    PALETTE_ANCHORS,
    STOCK_ANCHORS,
    withPrefix,
    without,
} from './anchors.ts'
import type { Probe } from './comparison.ts'

export interface OfferFixture {
    readonly name: string
    /** The entry stylesheet. */
    readonly css: string
    /** Other project files. */
    readonly files: Readonly<Record<string, string>>
    /** The installation prefix, as a class spells it (`tw:`). */
    readonly prefix: string
    /** Values its own plugins and utilities accept, which neither the bundle nor the theme names. */
    readonly words: readonly string[]
    /** Theme declarations its tokens stand for, which only TX's projection adds. */
    readonly projected: string
    readonly anchors: Readonly<Record<string, string>>
    /** Segments that must be offered, by hand. */
    readonly aliases: readonly string[]
    /** Finite spellings that must not be a class here, each with the key its class has elsewhere. */
    readonly absent: Readonly<Record<string, string>>
}

const fixture = (
    name: string,
    css: string,
    more: Partial<Omit<OfferFixture, 'name' | 'css'>> = {}
): OfferFixture => ({
    name,
    css,
    files: {},
    prefix: '',
    words: [],
    projected: '',
    anchors: STOCK_ANCHORS,
    aliases: ['$hover', '$md', '$maxMd', '$atSm', '$groupHover', '$dark'],
    absent: {},
    ...more,
})

const IMPORT = '@import "tailwindcss";\n'

/**
 * One color in place of Tailwind's 244. The stock and the prefixed entries check the whole palette; every other entry
 * is about something else, and a palette is most of an entry's classes.
 */
const ONE_COLOR = '@theme { --color-*: initial; --color-ink: #111111; }\n'

const RADII = ['rounded', 'rounded-tl', 'rounded-e-md']

/** Anchors that name no theme value, so a theme reset keeps them. */
const THEMELESS = [
    'filter',
    'filter-none',
    'backdrop-filter',
    'backdrop-filter-none',
    'inset-shadow-none',
    '-bg-conic',
    'bg-linear-to-r',
    'flex-shrink',
    'flex-grow',
    'order-none',
    'items-center',
    'justify-between',
    'place-items-center',
    'overflow-x-auto',
    'truncate',
    'sr-only',
    'size-full',
    'top-full',
    'antialiased',
    'break-normal',
    'outline-hidden',
    'divide-dashed',
    'text-center',
    'line-clamp-none',
    'transform-gpu',
]

const themeless: Record<string, string> = Object.fromEntries(
    Object.entries(STOCK_ANCHORS).filter(([name]) => THEMELESS.includes(name))
)

/** A functional plugin utility with a default, named values, negatives and named modifiers. */
const STRIPE = `export default {
    handler({ matchUtilities }) {
        matchUtilities(
            {
                stripe: (value, { modifier }) => ({
                    'scroll-margin-top': value,
                    ...(modifier === null ? {} : { 'scroll-margin-bottom': modifier }),
                }),
            },
            {
                values: { DEFAULT: '1px', thin: '2px' },
                supportsNegativeValues: true,
                modifiers: { compact: '3px' },
            }
        )
    },
}
`

const STRIPES = {
    stripe: 'scrollMargin',
    'stripe-thin': 'scrollMargin',
    '-stripe-thin': 'scrollMargin',
}

const TOKENS = `import { tx } from '@tailwind-x/core'

export const tokens = tx.defineTokens({ color: { brand: tx.token() } })

export const theme = tx.createTheme(tokens, { color: { brand: '#123456' } })
`

export const DEFAULT_FIXTURE = fixture('default', IMPORT)

export const PREFIX_FIXTURE = fixture(
    'prefix and important',
    '@import "tailwindcss" prefix(tw) important;\n',
    { prefix: 'tw:', anchors: withPrefix(STOCK_ANCHORS, 'tw:') }
)

/** An entry about something other than its palette. */
const project = (
    name: string,
    css: string,
    more: Partial<Omit<OfferFixture, 'name' | 'css'>> = {}
): OfferFixture =>
    fixture(name, css + ONE_COLOR, {
        ...more,
        anchors: { ...PALETTE_ANCHORS, ...more.anchors },
        absent: { 'bg-red-500': 'backgroundColor', ...more.absent },
    })

/** The anchors of a project entry without some. */
const dropped = (names: readonly string[]): Record<string, string> =>
    without(PALETTE_ANCHORS, names)

/** Every other entry of the matrix. */
export const PROJECT_FIXTURES: readonly OfferFixture[] = [
    fixture(
        'radius reset',
        `${IMPORT}${ONE_COLOR}@theme { --radius-*: initial; }\n`,
        {
            anchors: dropped(RADII),
            absent: { rounded: 'borderRadius', 'rounded-md': 'borderRadius' },
        }
    ),
    fixture(
        'global reset',
        `${IMPORT}@theme { --*: initial; --radius: 9px; }\n`,
        {
            anchors: {
                ...themeless,
                rounded: 'borderRadius',
                'rounded-tl': 'borderRadius',
            },
            aliases: ['$hover', '$groupHover', '$dark'],
            absent: {
                'rounded-md': 'borderRadius',
                'max-w-screen-sm': 'maxWidth',
                'bg-red-500': 'backgroundColor',
            },
        }
    ),
    fixture(
        'inline redefinition under a prefix',
        `@import "tailwindcss" prefix(tw);\n${ONE_COLOR}@theme inline { --radius-md: 9px; }\n`,
        { prefix: 'tw:', anchors: withPrefix(PALETTE_ANCHORS, 'tw:') }
    ),
    project(
        'new theme names',
        `${IMPORT}@theme { --breakpoint-n: 61rem; --inset-shadow: 0 1px 3px black; }\n`,
        {
            anchors: {
                'max-w-screen-n': 'maxWidth',
                'inset-shadow': 'boxShadow',
            },
            aliases: ['$n', '$maxN', '$minN'],
        }
    ),
    project(
        'overlapping @utility',
        `${IMPORT}@theme { --notch-md: 8px; --notch-wide: 12px; }\n@utility rounded-* { margin: --value(--notch-*); }\n`,
        { anchors: { 'rounded-wide': 'margin' } }
    ),
    project('@plugin', `${IMPORT}@plugin "./stripe.mjs";\n`, {
        files: { 'src/stripe.mjs': STRIPE },
        words: ['thin', 'compact'],
        anchors: STRIPES,
    }),
    project('@config', `${IMPORT}@config "./tailwind.config.mjs";\n`, {
        files: {
            'src/stripe.mjs': STRIPE,
            'src/tailwind.config.mjs': `import stripe from './stripe.mjs'

export default { theme: { extend: { borderRadius: { card: '11px' } } }, plugins: [stripe] }
`,
        },
        words: ['thin', 'compact', 'card'],
        anchors: { ...STRIPES, 'rounded-card': 'borderRadius' },
    }),
    project(
        'custom variant only',
        `${IMPORT}@custom-variant probe-first (&[data-probe="first"]);\n`,
        { aliases: ['$probeFirst', '$groupProbeFirst'] }
    ),
    project('tokens only', IMPORT, {
        files: { 'src/tokens.ts': TOKENS },
        projected: '@theme inline { --color-brand: #123456; }\n',
        words: ['brand'],
        anchors: { 'bg-brand': 'backgroundColor' },
    }),
]

export const FIXTURES: readonly OfferFixture[] = [
    DEFAULT_FIXTURE,
    PREFIX_FIXTURE,
    ...PROJECT_FIXTURES,
]

/** The project files of a fixture: its stylesheet, config and sources. */
export const fixtureFiles = (
    item: Pick<OfferFixture, 'css' | 'files'>
): Record<string, string> => ({
    'package.json': '{ "name": "offers", "version": "1.0.0" }\n',
    'tx.config.ts': `export default {
    entries: {
      app: {
        css: './src/styles.css',
        include: ['./src/**/*.ts'],
        output: './dist/app.css',
      },
    },
}
`,
    'src/styles.css': item.css,
    ...item.files,
})

/** Open forms: typos and wrong keys that must fail, and right forms that must pass. */
export function probesOf({ prefix: p, absent }: OfferFixture): Probe[] {
    const wrong = (key: string, spelling: string): Probe => ({
        key,
        spelling: p + spelling,
        valid: false,
    })
    const right = (key: string, spelling: string): Probe => ({
        key,
        spelling: p + spelling,
        valid: true,
    })
    return [
        wrong('borderRadius', 'rounded-typoed'),
        wrong('padding', 'p-typoed'),
        wrong('backgroundColor', 'bg-typoed'),
        wrong('filter', 'filter-typoed'),
        wrong('padding', 'items-center'),
        wrong('filter', 'truncate'),
        wrong('utilities', 'items-center'),
        wrong('color', 'text-center'),
        ...Object.entries(absent).map(([name, key]) => wrong(key, name)),
        right('padding', '[padding:3px]'),
        right('padding', 'hover:[padding:3px]'),
        right('padding', '[padding:3px]!'),
        right('alignItems', 'hover:items-center'),
        right('alignItems', 'items-center!'),
        // A root whose modifier is any name (a named container) lists none: the name types under its key all the same.
        right('containerType', '@container/sidebar'),
        right('containerType', '@container-normal/sidebar'),
        wrong('display', '@container/sidebar'),
        ...(p === ''
            ? []
            : [
                  // Without its installation prefix a class is no class of the entry.
                  { key: 'alignItems', spelling: 'items-center', valid: false },
              ]),
    ]
}

/** Classes under a variant Tailwind parses nothing or prints nothing for: the compiler must refuse each. */
export const DEAD_VARIANTS: readonly string[] = [
    'group-not-hover',
    'peer-not-focus',
    'not-group-typoed',
]
