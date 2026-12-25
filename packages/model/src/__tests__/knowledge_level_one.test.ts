import assert from 'node:assert/strict'
import { CLASS_NARROWABLE, CLASS_NARROWER } from '../keys/cells.ts'
import {
    LevelOneKnowledge,
    TailwindEvidence,
    placeDeclarations,
    selectsOtherElement,
} from '@tailwind-x/model'
import { describe, test } from 'vitest'
import { CORE, cls, state } from './support/evidence.ts'

const knowledge = new LevelOneKnowledge(state(CORE))
const keyOf = (candidate: string) => {
    const fact = knowledge.fact(candidate)
    assert.ok(fact, candidate)
    return fact.key.kind === 'key'
        ? fact.key.key
        : `utilities(${fact.key.reason})`
}

describe('declaration targets (§3.1 step 3)', () => {
    test('a nested same-element selector is a condition; a combinator or pseudo-element is another element', () => {
        const at = (path: string[]) => {
            const [declaration] = placeDeclarations({
                property: 'color',
                value: 'red',
                important: false,
                path,
            })
            assert.ok(declaration)
            return declaration
        }
        assert.deepEqual([at([]).target, at([]).unconditional], ['', true])
        assert.deepEqual(
            [at(['&:hover']).target, at(['&:hover']).unconditional],
            ['', false]
        )
        assert.equal(at(['@media (hover: hover)']).insideAtRule, true)
        assert.equal(
            at([':where(& > :not(:last-child))']).target,
            ':where(& > :not(:last-child))'
        )
        // The condition is what the declaration applies under at its target (TX1211 compares like with like).
        assert.deepEqual(
            [
                at([]).condition,
                at(['&:hover']).condition,
                at(['@media (hover: hover)', '&:hover']).condition,
                at(['@supports (x: y)', ':where(& > *)']).condition,
            ],
            ['', '&:hover', '@media (hover: hover) &:hover', '@supports (x: y)']
        )
        assert.equal(at(['&::placeholder']).foreign, true)
        assert.equal(at(['&:has(img)']).foreign, false)
        assert.equal(at(['&:not(.a > .b)']).foreign, false)
    })

    test('legacy pseudo-elements share the modern selector subject', () => {
        for (const name of ['before', 'after', 'first-letter', 'first-line']) {
            const at = (selector: string) =>
                placeDeclarations({
                    property: 'color',
                    value: 'red',
                    important: false,
                    path: [selector],
                })
            assert.deepEqual(at(`&:${name}`), at(`&::${name}`))
            assert.equal(selectsOtherElement(`&:${name}`), true)
        }
        assert.equal(selectsOtherElement('&[data-label=":before"]'), false)
        assert.equal(selectsOtherElement('&:not([data-label=":after"])'), false)
        assert.equal(selectsOtherElement('&:before-other'), false)
    })

    test('order alone cannot certify a nested conditional declaration', () => {
        const level = new LevelOneKnowledge(
            state([
                cls('panel-grid', [
                    ['place-items', 'center'],
                    ['align-items', 'end', ['&[aria-expanded=true]']],
                ]),
                cls('plain-grid', [['place-items', 'center']]),
                cls('items-start', [['align-items', 'start']]),
                cls('conditional-items', [
                    ['align-items', 'end', ['@media (hover: hover)']],
                ]),
            ])
        )
        assert.equal(level.flags('panel-grid') & CLASS_NARROWABLE, 0)
        assert.equal(level.flags('conditional-items') & CLASS_NARROWER, 0)
        assert.equal(
            level.flags('plain-grid') & CLASS_NARROWABLE,
            CLASS_NARROWABLE
        )
        assert.equal(
            level.flags('items-start') & CLASS_NARROWER,
            CLASS_NARROWER
        )
        const restored = new LevelOneKnowledge(level.evidence, level.sketches())
        for (const candidate of level.candidates)
            assert.equal(
                restored.flags(candidate),
                level.flags(candidate),
                candidate
            )
    })

    test('each selector alternative has its own declaration and condition', () => {
        const declarations = placeDeclarations({
            property: 'padding',
            value: '4px',
            important: true,
            path: ['@media (width >= 40rem)', ':is(&, & > svg, & > span)'],
        })
        assert.deepEqual(
            declarations.map((d) => [d.target, d.condition, d.important]),
            [
                ['', '@media (width >= 40rem) :is(&)', true],
                [':is(& > svg)', '@media (width >= 40rem)', true],
                [':is(& > span)', '@media (width >= 40rem)', true],
            ]
        )
    })

    test('the subject decides: list commas and ancestors are conditions on the element, not combinators', () => {
        // Tailwind's own variant selectors (4.0–4.3): open, ltr, dark, in-*, group-hover keep the element.
        for (const selector of [
            '&:is([open], :popover-open, :open)',
            '&:where(:dir(ltr), [dir="ltr"], [dir="ltr"] *)',
            '&:where(.dark, .dark *)',
            ':where(.group) &',
            '&:is(:where(.group):hover *)',
            '&:is(:where(.peer):checked ~ *)',
            '&:where([data-state="open"], [aria-label="a, b"])',
        ])
            assert.equal(selectsOtherElement(selector), false, selector)
        // marker, selection, *, **, [&>svg]: another element in some alternative.
        for (const selector of [
            '& *::marker, &::marker',
            '& *::selection, &::selection',
            ':is(& > *)',
            ':is(& *)',
            '&>svg',
            '& > svg',
            '.parent &::before',
        ])
            assert.equal(selectsOtherElement(selector), true, selector)
    })
})

describe('Level 1 keys (keys-and-merging §3.1)', () => {
    test('one property, a shorthand, a direction', () => {
        assert.equal(keyOf('p-4'), 'padding')
        assert.equal(keyOf('pt-2'), 'padding')
        assert.equal(keyOf('place-items-center'), 'placeItems')
        assert.equal(keyOf('items-start'), 'alignItems')
    })

    test('a certified default is no write: text sizes are fontSize, their cells only font-size', () => {
        assert.equal(keyOf('text-lg'), 'fontSize')
        assert.deepEqual(knowledge.fact('text-lg')?.cells, [
            { target: '', cells: ['fontSize'] },
        ])
        assert.deepEqual(knowledge.fact('transition')?.properties, [
            'transitionProperty',
        ])
        assert.equal(keyOf('duration-300'), 'transitionDuration')
        assert.equal(keyOf('ease-in-out'), 'transitionTimingFunction')
    })

    test('a helper variable counts as its readers, through other helpers', () => {
        assert.equal(keyOf('shadow-sm'), 'boxShadow')
        assert.equal(keyOf('ring-1'), 'boxShadow')
        assert.equal(keyOf('ring-black'), 'boxShadow')
        assert.equal(keyOf('ring-offset-2'), 'boxShadow')
        assert.deepEqual(knowledge.graph.readers('--tw-ring-color', ''), [
            'boxShadow',
        ])
        // box-shadow only reads helper variables: a link.
        assert.ok(
            knowledge.fact('shadow-sm')?.cells[0]?.cells.includes('boxShadow~')
        )
    })

    test('the lead property: the first value property of its root, else the first property', () => {
        assert.deepEqual(knowledge.valueProperties('size'), ['height', 'width'])
        assert.equal(keyOf('size-4'), 'width')
        assert.equal(keyOf('size-full'), 'width')
        assert.equal(keyOf('truncate'), 'overflow')
    })

    test('a class that styles another element goes under what it sets there', () => {
        const space = knowledge.fact('space-x-4')
        assert.equal(keyOf('space-x-4'), 'margin')
        assert.equal(space?.target, ':where(& > :not(:last-child))')
        assert.equal(keyOf('placeholder-gray-400'), 'color')
        assert.equal(
            knowledge.fact('placeholder-gray-400')?.target,
            '&::placeholder'
        )
    })

    test('markers and classes without a property go under utilities', () => {
        assert.equal(keyOf('group'), 'utilities(marker)')
        const unread = new LevelOneKnowledge(
            state([
                ...CORE,
                cls('[--card-gap:12px]', [['--card-gap', '12px']], {
                    parse: {
                        kind: 'arbitrary',
                        root: '--card-gap',
                        hasValue: true,
                    },
                }),
            ])
        )
        const fact = unread.fact('[--card-gap:12px]')
        assert.deepEqual(fact?.key, {
            kind: 'utilities',
            reason: 'no-property',
        })
        // Nothing reads it, but the class only declares it: it still writes it.
        assert.deepEqual(fact?.cells, [{ target: '', cells: ['--card-gap'] }])
    })
})

describe('certification (keys-and-merging §4.3)', () => {
    test('a wider class sorting first certifies both flags', () => {
        assert.equal(
            knowledge.flags('items-start') & CLASS_NARROWER,
            CLASS_NARROWER
        )
        assert.equal(
            knowledge.flags('place-items-center') & CLASS_NARROWABLE,
            CLASS_NARROWABLE
        )
        assert.equal(knowledge.flags('w-8') & CLASS_NARROWER, CLASS_NARROWER)
    })

    test('a narrower class sorting before a wider one breaks certification, and is reported', () => {
        const swapped = new LevelOneKnowledge(
            state([
                cls('items-start', [['align-items', 'flex-start']]),
                cls('place-items-center', [['place-items', 'center']]),
            ])
        )
        assert.equal(swapped.flags('items-start') & CLASS_NARROWER, 0)
        assert.deepEqual(swapped.certification.uncertified(), [
            { wider: 'place-items-center', narrower: 'items-start' },
        ])
    })
})

describe('evidence records', () => {
    test('a Level 1 evidence round-trips through its format-1 codec', () => {
        const evidence = state(CORE)
        assert.deepEqual(
            TailwindEvidence.decode(TailwindEvidence.encode(evidence)),
            evidence
        )
    })
})
