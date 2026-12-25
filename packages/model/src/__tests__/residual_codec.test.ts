import assert from 'node:assert/strict'
import {
    assignmentKey,
    LevelOneKnowledge,
    mergeCellKey,
    ResidualCodec,
} from '@tailwind-x/model'
import {
    CLASS_IMPORTANT,
    CLASS_NARROWABLE,
    CLASS_NARROWER,
} from '../keys/cells.ts'
import { describe, test } from 'vitest'
import { CORE, state } from './support/evidence.ts'

const knowledge = new LevelOneKnowledge(state(CORE))
const codec = new ResidualCodec(new Map([['&::placeholder', 'placeholder']]))
const fact = (candidate: string) => {
    const found = knowledge.fact(candidate)
    assert.ok(found, candidate)
    return found
}
const nameOf = (candidate: string) =>
    assignmentKey(fact(candidate).key, [candidate])

describe('mergeCellKey (residual ABI, keys-and-merging §8)', () => {
    test('the bare name at the root; the path JSON and U+001F under a variant', () => {
        assert.equal(mergeCellKey([], 'padding'), 'padding')
        assert.equal(
            mergeCellKey(['md', 'hover'], 'padding'),
            '["md","hover"]\u001fpadding'
        )
    })
})

describe('ResidualCodec: keys and cells are path-qualified (§4.2)', () => {
    test('an element class: its key and cells at the path', () => {
        assert.deepEqual(codec.residual(fact('p-4'), [], nameOf('p-4')), {
            key: 'padding',
            cells: fact('p-4').cells[0]!.cells.toSorted(),
        })
        const hover = codec.residual(fact('p-4'), ['hover'], nameOf('p-4'))
        assert.equal(hover.key, '["hover"]\u001fpadding')
        assert.ok(
            hover.cells.every((cell) => cell.startsWith('["hover"]\u001f'))
        )
    })

    test('a target a registered variant names shares that variant’s path: placeholder-gray-400 meets $placeholder', () => {
        const placeholder = codec.residual(
            fact('placeholder-gray-400'),
            [],
            nameOf('placeholder-gray-400')
        )
        assert.equal(placeholder.key, '["placeholder"]\u001fcolor')
        assert.ok(placeholder.cells.includes('["placeholder"]\u001fcolor'))
    })

    test('any other foreign target is qualified by its selector: space-x-4 never meets m-4', () => {
        const space = codec.residual(fact('space-x-4'), [], nameOf('space-x-4'))
        assert.equal(space.key, '@:where(& > :not(:last-child))|margin')
        assert.ok(
            space.cells.every((cell) =>
                cell.startsWith('@:where(& > :not(:last-child))|')
            )
        )
    })

    test('cells are unique and in UTF-8 order', () => {
        const cells = codec.cells(fact('size-4'), ['md'])
        assert.deepEqual(cells, [...new Set(cells)].toSorted())
    })

    test('the flag word: the narrowing flags as certified, CLASS_IMPORTANT added only when important (I6)', () => {
        assert.equal(codec.flags(0, false), 0)
        assert.equal(codec.flags(0, true), CLASS_IMPORTANT)
        assert.equal(
            codec.flags(CLASS_NARROWER | CLASS_NARROWABLE, false),
            CLASS_NARROWER | CLASS_NARROWABLE
        )
        assert.equal(
            codec.flags(CLASS_NARROWER, true),
            CLASS_NARROWER | CLASS_IMPORTANT
        )
    })
})
