import assert from 'node:assert/strict'
import { describe, test } from 'vitest'
import { AnimationNames } from './animation_names.ts'

// The names of an `animation`
// shorthand are read per CSS Animations Level 1, so a timing keyword is never mistaken for a keyframes name.
const none = new AnimationNames(new Map())
const names = (value: string): readonly string[] =>
    none.read('animation', value)
const read = (value: string): readonly string[] =>
    none.read('animation-name', value)

describe('animation shorthand names (CSS Animations Level 1)', () => {
    test('a timing keyword is the easing function, not the name', () => {
        assert.deepEqual(names('spin 1s linear infinite'), ['spin'])
        assert.deepEqual(names('ping 1s cubic-bezier(0, 0, 0.2, 1) infinite'), [
            'ping',
        ])
        assert.deepEqual(names('wiggle 1s ease-in-out'), ['wiggle'])
    })

    test('the same word is the easing function once and then the name', () => {
        assert.deepEqual(names('linear 1s linear'), ['linear'])
        assert.deepEqual(names('1s linear linear'), ['linear'])
    })

    test('any order of the other subproperties leaves the name', () => {
        assert.deepEqual(names('1s ease-in-out 2 reverse both paused fade'), [
            'fade',
        ])
        assert.deepEqual(
            names('fade paused both reverse 2 ease-in-out 1s 2s'),
            ['fade']
        )
    })

    test('none fills the fill-mode and then names nothing', () => {
        assert.deepEqual(names('none'), [])
        assert.deepEqual(names('none none'), [])
        assert.deepEqual(names('spin 1s none'), ['spin'])
    })

    test('a comma list names each item; a string is a name', () => {
        assert.deepEqual(names('spin 1s linear, ping 2s infinite'), [
            'spin',
            'ping',
        ])
        assert.deepEqual(names('"probe wave" 1s linear'), ['probe wave'])
    })

    test('steps() and cubic-bezier() and times are never names', () => {
        assert.deepEqual(names('steps(4, end) 1s'), [])
        assert.deepEqual(names('cubic-bezier(0.4, 0, 0.6, 1) 500ms'), [])
        assert.deepEqual(names('.5s 1e1s -1s 3'), [])
    })

    test('animation-name takes every item and skips none and CSS-wide keywords', () => {
        assert.deepEqual(read('linear, "quoted", spin'), [
            'linear',
            'quoted',
            'spin',
        ])
        assert.deepEqual(read('none'), [])
        assert.deepEqual(read('inherit, initial'), [])
    })

    test('other properties name nothing', () => {
        assert.deepEqual(none.read('content', 'spin'), [])
        assert.deepEqual(none.read('animation-duration', '1s'), [])
    })

    test('var() resolves first through printed values, then the grammar applies', () => {
        const printed = new AnimationNames(
            new Map([
                ['--animate-spin', ['spin 1s linear infinite']],
                ['--easing', ['linear']],
                ['--alias', ['var(--animate-spin)']],
                ['--quoted', ['"probe-wave"']],
                ['--loop', ['var(--loop)']],
                ['--pair', ['a 1s', 'b 1s']],
            ])
        )
        assert.deepEqual(printed.read('animation', 'var(--animate-spin)'), [
            'spin',
        ])
        assert.deepEqual(printed.read('animation', 'var(--alias)'), ['spin'])
        // `--easing` resolves into the shorthand before the grammar runs: `linear` is the easing, `x` the name.
        assert.deepEqual(printed.read('animation', 'x 1s var(--easing)'), ['x'])
        // Resolved first, `linear 1s` is the easing function and a time: no name.
        assert.deepEqual(printed.read('animation', 'var(--easing) 1s'), [])
        assert.deepEqual(printed.read('animation-name', 'var(--quoted)'), [
            'probe-wave',
        ])
        assert.deepEqual(printed.read('animation', 'var(--missing, wave 1s)'), [
            'wave',
        ])
        assert.deepEqual(printed.read('animation', 'var(--loop)'), [])
        assert.deepEqual(printed.read('animation', 'var(--pair)'), ['a', 'b'])
    })

    // Session reference F and CSS Custom Properties Level 1 §§2.3 and 3 govern token boundaries and cyclic references.
    test('variable substitution preserves each token’s boundary', () => {
        const printed = new AnimationNames(
            new Map([
                ['--d', ['350ms']],
                ['--a', ['350ms']],
                ['--b', ['enter']],
            ])
        )
        assert.deepEqual(
            [
                printed.read('animation', 'var(--d)enter'),
                printed.read('animation', 'var(--a)var(--b)'),
                printed.read('animation', 'var(--b)var(--a)'),
            ],
            [['enter'], ['enter'], ['enter']]
        )
        assert.deepEqual(printed.read('animation', 'var(--a)var(--a)enter'), [
            'enter',
        ])
    })

    test('a direct cycle uses the declaration’s fallback when present', () => {
        const printed = new AnimationNames(
            new Map([['--direct', ['var(--direct, decoy)']]])
        )
        assert.deepEqual(printed.read('animation-name', 'var(--direct)'), [])
        assert.deepEqual(
            printed.read('animation-name', 'var(--direct, enter)'),
            ['enter']
        )
    })

    test('an indirect cycle uses the declaration’s fallback when present', () => {
        const printed = new AnimationNames(
            new Map([
                ['--a', ['var(--b)']],
                ['--b', ['var(--a)']],
            ])
        )
        assert.deepEqual(printed.read('animation', 'var(--a) enter'), [])
        assert.deepEqual(printed.read('animation', 'var(--a, enter) 1s'), [
            'enter',
        ])
    })

    // Only the branch taken counts, so a reference inside a fallback that is not taken is not followed and closes no
    // cycle: Chromium uses `--ready`.
    test('a reference in a fallback that is not taken closes no cycle', () => {
        const printed = new AnimationNames(
            new Map([
                ['--ready', ['decoy']],
                ['--a', ['var(--ready, var(--b))']],
                ['--b', ['var(--a)']],
            ])
        )
        assert.deepEqual(printed.read('animation-name', 'var(--a, enter)'), [
            'decoy',
        ])
    })

    test('a long chain of distinct properties still supplies an animation name', () => {
        const properties = new Map<string, readonly string[]>([
            ['--step-40', ['enter']],
        ])
        for (let index = 0; index < 40; index++)
            properties.set(`--step-${index}`, [`var(--step-${index + 1})`])
        assert.deepEqual(
            new AnimationNames(properties).read('animation', 'var(--step-0)'),
            ['enter']
        )
    })

    // Cycles come from the printed values' references, each printed value on its own.
    test('a cyclic printed value drops only itself, and a reference into a cycle takes the fallback', () => {
        const properties = new Map<string, readonly string[]>([
            ['--multi', ['fade', 'var(--multi), extra']],
            ['--p', ['var(--q)']],
            ['--q', ['var(--r)']],
            ['--r', ['var(--q)']],
            ['--d', ['350ms']],
            ['--sib', ['var(--d) var(--d) appear']],
            ['--empty', ['']],
            ['--c300', ['glow 1s']],
        ])
        for (let index = 0; index < 300; index++)
            properties.set(`--c${index}`, [`var(--c${index + 1})`])
        const printed = new AnimationNames(properties)
        assert.deepEqual(
            [
                printed.read('animation', 'var(--multi)'),
                printed.read('animation', 'var(--p) 1s spin'),
                printed.read('animation', 'var(--p, wave)'),
                printed.read('animation', 'var(--sib)'),
                printed.read('animation', 'var(--empty) spin 1s'),
                printed.read('animation', 'var(--none, a 1s, b 2s)'),
                printed.read('animation', 'var(--c0)'),
            ],
            [['fade'], [], ['wave'], ['appear'], ['spin'], ['a', 'b'], ['glow']]
        )
    })

    // As in a browser, a cycle is a property met again on
    // the current substitution chain; it invalidates the chain from that property on, whose own `var()` then takes its
    // fallback. Printed values that meet only across selectors are no cycle.
    test('a property met again on the substitution chain takes the fallback, and nothing else is a cycle', () => {
        const scaled = new AnimationNames(
            new Map([
                ['--duration', ['200ms', 'calc(var(--motion-duration) * 2)']],
                ['--motion-duration', ['var(--duration)']],
                ['--x', ['fade', 'var(--y)']],
                ['--y', ['var(--x)']],
            ])
        )
        assert.deepEqual(
            [
                scaled.read('animation', 'pop var(--motion-duration) both'),
                scaled.read('animation', 'var(--y) 1s'),
                scaled.read('animation', 'var(--y, still) 1s'),
            ],
            [['pop'], ['fade'], ['fade', 'still']]
        )
        const chain = new AnimationNames(
            new Map([
                ['--a', ['var(--b) 1s']],
                ['--b', ['var(--a, decoy)']],
            ])
        )
        assert.deepEqual(
            [
                chain.read('animation', 'var(--a, orbit)'),
                chain.read('animation', 'var(--b, drift) 2s'),
            ],
            [['orbit'], ['drift']]
        )
    })

    // In a swap printed under one selector, the other selector’s value of the same
    // property is still an alternative, so one extra keyframes block can be included; none is dropped.
    test('a same-selector swap over-includes the other selector’s name and drops none', () => {
        const printed = new AnimationNames(
            new Map([
                ['--enter', ['slide-in', 'var(--exit)']],
                ['--exit', ['slide-out', 'var(--enter)']],
            ])
        )
        assert.deepEqual(printed.read('animation', 'var(--enter) 300ms'), [
            'slide-in',
            'slide-out',
        ])
        const swap = new AnimationNames(
            new Map([
                ['--a', ['var(--b)']],
                ['--b', ['var(--a)']],
            ])
        )
        assert.deepEqual(swap.read('animation', 'var(--a, settle) 1s'), [
            'settle',
        ])
    })

    test('a list extended through an alias in another selector keeps both base and added keyframes', () => {
        const extended = new AnimationNames(
            new Map([
                ['--anims', ['base-fade 1s', 'var(--base-anims), wiggle 1s']],
                ['--base-anims', ['var(--anims)']],
            ])
        )
        assert.deepEqual(extended.read('animation', 'var(--anims)'), [
            'base-fade',
            'wiggle',
        ])
        // Direct self-reference still drops the self-cyclic printed value alone.
        const direct = new AnimationNames(
            new Map([['--anims', ['base-fade 1s', 'var(--anims), wiggle 1s']]])
        )
        assert.deepEqual(direct.read('animation', 'var(--anims)'), [
            'base-fade',
        ])
    })
})
