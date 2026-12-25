import assert from 'node:assert/strict'
import type valueParser from 'postcss-value-parser'
import { describe, test, vi } from 'vitest'
import { AnimationNames } from './animation_names.ts'

// Keyframes (session reference F): resolving `var()` takes only the branch CSS takes, and
// identical printed values count once, so a value costs the same in a custom property as at the top level. The work
// is counted, not timed: every read of a parsed node's `type`, per printed text the node was parsed from.
const { work, watch } = vi.hoisted(() => {
    const reads = new Map<string, number>()
    const watched = (
        node: valueParser.Node,
        text: string
    ): valueParser.Node => {
        if (node.type === 'function')
            node.nodes = node.nodes.map((inner) => watched(inner, text))
        return new Proxy(node, {
            get(target, key, receiver) {
                if (key === 'type') reads.set(text, (reads.get(text) ?? 0) + 1)
                return Reflect.get(target, key, receiver)
            },
        })
    }
    return { work: reads, watch: watched }
})

vi.mock('postcss-value-parser', async (importOriginal) => {
    const actual = (await importOriginal<{ default: typeof valueParser }>())
        .default
    const parse = (value: string): valueParser.ParsedValue => {
        const parsed = actual(value)
        parsed.nodes = parsed.nodes.map((node) => watch(node, value))
        return parsed
    }
    return { default: Object.assign(parse, actual) }
})

/** The names `property: value` refers to, and the node reads spent on each printed text. */
function measure(
    properties: Readonly<Record<string, readonly string[]>>,
    property: string,
    value: string
): {
    readonly names: readonly string[]
    readonly reads: (text: string) => number
} {
    work.clear()
    const names = new AnimationNames(new Map(Object.entries(properties))).read(
        property,
        value
    )
    const counted = new Map(work)
    return { names, reads: (text) => counted.get(text) ?? 0 }
}

/** `values`, each printed once per prefix: the way a sheet prints a custom property under several variants. */
function printedUnder(
    prefixes: number,
    values: readonly string[]
): readonly string[] {
    return Array.from({ length: prefixes }, () => values).flat()
}

const DURATIONS = [
    '75ms',
    '100ms',
    '150ms',
    '200ms',
    '300ms',
    '500ms',
    '700ms',
    '1000ms',
]
const DELAYS = DURATIONS.map((duration) => `calc(${duration})`)

// A large sheet on Tailwind 4.3.5: tw-animate-css's idiom
// in a project `@theme` token, with ordinary `duration-*`, `ease-*` and `delay-*` classes under six variant prefixes.
const PANEL_IN =
    'panel-in var(--tw-animation-duration, var(--tw-duration, .2s)) var(--tw-ease, ease-out) var(--tw-animation-delay, 0s) var(--tw-animation-iteration-count, 1) var(--tw-animation-direction, normal) var(--tw-animation-fill-mode, both)'

function sheet(prefixes: number): Readonly<Record<string, readonly string[]>> {
    return {
        '--tw-duration': printedUnder(prefixes, DURATIONS),
        '--tw-ease': printedUnder(prefixes, [
            'var(--ease-in)',
            'var(--ease-out)',
            'var(--ease-in-out)',
            'linear',
        ]),
        '--ease-in': ['cubic-bezier(0.4, 0, 1, 1)'],
        '--ease-out': ['cubic-bezier(0, 0, 0.2, 1)'],
        '--ease-in-out': ['cubic-bezier(0.4, 0, 0.2, 1)'],
        '--tw-animation-delay': printedUnder(prefixes, DELAYS),
        '--tw-animation-duration': ['0.3s', 'initial'],
        '--tw-animation-iteration-count': ['infinite', '1', 'initial'],
        '--tw-animation-direction': ['reverse', 'initial'],
        '--tw-animation-fill-mode': ['forwards', 'both', 'initial'],
        '--animate-panel-in': [PANEL_IN],
    }
}

/** Node reads on the printed texts of every property but `skipped`. */
function workOn(
    reads: (text: string) => number,
    properties: Readonly<Record<string, readonly string[]>>,
    skipped: readonly string[]
): number {
    const texts = new Set(
        Object.entries(properties)
            .filter(([name]) => !skipped.includes(name))
            .flatMap(([, values]) => values)
    )
    return [...texts].reduce((sum, text) => sum + reads(text), 0)
}

describe('var() resolution cost (CSS Custom Properties Level 1)', () => {
    test('a theme token in tw-animate’s idiom costs inside a custom property what its value costs at the top level', () => {
        const properties = sheet(6)
        const topLevel = measure(properties, 'animation', PANEL_IN)
        const inPath = measure(
            properties,
            'animation',
            'var(--animate-panel-in)'
        )
        assert.deepEqual(
            [topLevel.names, inPath.names],
            [['panel-in'], ['panel-in']]
        )
        // `--tw-duration` is the fallback of a printed, non-cyclic property, so neither read takes it.
        // A fallback not taken is never followed; the bound below allows at most one read of it.
        const skipped = ['--animate-panel-in', '--tw-duration']
        assert.equal(
            workOn(inPath.reads, properties, skipped),
            workOn(topLevel.reads, properties, skipped)
        )
        const once = measure(properties, 'animation', 'var(--tw-duration)')
        for (const text of new Set(properties['--tw-duration']))
            assert.ok(inPath.reads(text) <= once.reads(text), text)
    })

    test('identical printed values count once, however often the sheet prints them', () => {
        const once = measure(sheet(1), 'animation', 'var(--animate-panel-in)')
        const sixTimes = measure(
            sheet(6),
            'animation',
            'var(--animate-panel-in)'
        )
        assert.deepEqual(
            [once.names, sixTimes.names],
            [['panel-in'], ['panel-in']]
        )
        const total = (reads: (text: string) => number): number =>
            [
                ...new Set(Object.values(sheet(1)).flat()),
                'var(--animate-panel-in)',
            ].reduce((sum, text) => sum + reads(text), 0)
        assert.equal(total(sixTimes.reads), total(once.reads))
    })

    test('a printed property that is not cyclic gives each of its values once, whatever its fallback holds', () => {
        const values = ['1s', '2s']
        const outer = { '--a': values, '--outer': ['var(--a, var(--b)) spin'] }
        const unprintedFallback = measure(outer, 'animation', 'var(--outer)')
        const printedFallback = measure(
            {
                ...outer,
                '--b': DURATIONS.map((duration) => `fade ${duration}`),
            },
            'animation',
            'var(--outer)'
        )
        assert.deepEqual(
            [unprintedFallback.names, printedFallback.names],
            [['spin'], ['spin']]
        )
        for (const value of values)
            assert.equal(
                printedFallback.reads(value),
                unprintedFallback.reads(value)
            )
    })
})
