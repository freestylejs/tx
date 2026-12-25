/** What crosses the oracle's process boundary is checked to its last member: a malformed message is never an answer. */
import { describe, expect, test } from 'vitest'
import { isReply, isRequest } from '../oracle/protocol.ts'

const SHEET = { base: '/project', css: '@import "tailwindcss";' }
const request = (task: unknown) => ({ tailwind: '/tw', sheet: SHEET, task })
const answered = (answer: unknown) => ({ ok: true, answer })

const CROSS = { roots: ['filter'], words: ['none'], prefilter: true }
const CLASSES = { kind: 'classes', names: ['flex'], crosses: [CROSS] }
const REGISTRY = {
    prefix: null,
    statics: ['flex'],
    functional: [['filter', 2]],
    variants: [['hover', 'static']],
    theme: [{ key: '--radius-md', value: '1px', options: 0 }],
    companions: [],
}
const SEGMENT = {
    segment: 'hover',
    variant: 'hover',
    kind: 'static',
    live: true,
    parsed: true,
}
const VARIANTS = { open: ['data'], segments: [SEGMENT] }

describe('a request', () => {
    test.each([
        [{ kind: 'registry' }],
        [{ kind: 'held' }],
        [CLASSES],
        [{ kind: 'variants', words: ['sm'] }],
        [{ kind: 'css', candidates: ['flex'] }],
    ])('%j is one', (task) => {
        expect(isRequest(request(task))).toBe(true)
    })

    test.each([
        [null],
        ['registry'],
        [{ kind: 'nothing' }],
        [{ ...CLASSES, names: [42] }],
        [{ ...CLASSES, crosses: null }],
        [{ ...CLASSES, crosses: [{ ...CROSS, prefilter: 1 }] }],
        [{ ...CLASSES, crosses: [{ ...CROSS, words: [null] }] }],
        [{ kind: 'variants' }],
        [{ kind: 'css', candidates: 'flex' }],
    ])('with the task %j is none', (task) => {
        expect(isRequest(request(task))).toBe(false)
    })

    test('without its Tailwind, or with a malformed sheet, is none', () => {
        const whole = request({ kind: 'registry' })
        expect(isRequest({ ...whole, tailwind: undefined })).toBe(false)
        expect(isRequest({ ...whole, sheet: { base: '/project' } })).toBe(false)
        expect(isRequest([whole])).toBe(false)
    })
})

describe('a reply', () => {
    test('is checked for the task that was asked', () => {
        expect(isReply('registry', answered(REGISTRY))).toBe(true)
        expect(
            isReply('registry', answered({ ...REGISTRY, prefix: 'tw' }))
        ).toBe(true)
        expect(isReply('held', answered(['none']))).toBe(true)
        expect(
            isReply('classes', answered({ names: ['flex'], pairs: 3 }))
        ).toBe(true)
        expect(isReply('variants', answered(VARIANTS))).toBe(true)
        expect(isReply('css', answered(['.flex {}', null]))).toBe(true)
        expect(isReply('css', answered(REGISTRY))).toBe(false)
        expect(isReply('css', { ok: false, error: 'failed' })).toBe(true)
    })

    test.each([
        [{ ...REGISTRY, prefix: false }],
        [{ ...REGISTRY, prefix: undefined }],
        [{ ...REGISTRY, statics: [1] }],
        [{ ...REGISTRY, functional: [null] }],
        [{ ...REGISTRY, functional: [['filter', '2']] }],
        [{ ...REGISTRY, functional: [['filter', 2, 3]] }],
        [{ ...REGISTRY, variants: [['hover', 'other']] }],
        [{ ...REGISTRY, theme: [{ key: 4, value: '1px', options: 0 }] }],
        [{ ...REGISTRY, theme: [{ key: '--a', value: 1, options: 0 }] }],
        [{ ...REGISTRY, theme: [{ key: '--a', value: '1', options: -1 }] }],
        [{ ...REGISTRY, companions: null }],
    ])('the registry %j is none', (answer) => {
        expect(isReply('registry', answered(answer))).toBe(false)
    })

    test.each([
        ['classes', { names: ['flex'], pairs: Number.NaN }],
        ['classes', { names: [null], pairs: 1 }],
        ['held', [1]],
        ['variants', { ...VARIANTS, open: [0] }],
        ['variants', { open: [], segments: [{ ...SEGMENT, kind: 'x' }] }],
        ['variants', { open: [], segments: [{ ...SEGMENT, live: 'yes' }] }],
        ['css', [undefined]],
    ] as const)('to %s, %j is none', (kind, answer) => {
        expect(isReply(kind, answered(answer))).toBe(false)
    })

    test('that neither answers nor names its error is none', () => {
        expect(isReply('css', { ok: false })).toBe(false)
        expect(isReply('css', { ok: 'true', answer: [] })).toBe(false)
        expect(isReply('css', null)).toBe(false)
    })
})
