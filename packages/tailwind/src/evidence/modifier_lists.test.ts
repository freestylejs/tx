// Unit tests of modifier-list interning: the lookup by list object answers what interning by content alone answers.
import { describe, expect, test } from 'vitest'
import { ModifierLists } from './modifier_lists.ts'

/** Interning by content alone, the rule the indexes follow. */
function byContent(lists: readonly (readonly string[] | undefined)[]) {
    const seen: string[] = []
    const indexes = lists.map((list) => {
        if (list === undefined) return null
        const key = JSON.stringify(list)
        const index = seen.indexOf(key)
        if (index !== -1) return index
        seen.push(key)
        return seen.length - 1
    })
    return { indexes, lists: seen.map((key) => JSON.parse(key) as string[]) }
}

describe('ModifierLists', () => {
    test('a shared list, an equal copy and a new list: first-use indexes, as by content', () => {
        const opacity = ['0', '5', '10']
        const sizes = ['xs', 'sm']
        const sequence = [
            opacity,
            undefined,
            sizes,
            opacity,
            [...opacity],
            ['xs', 'sm'],
            ['10', '5', '0'],
            sizes,
        ]
        const lists = new ModifierLists()
        const indexes = sequence.map((list) => lists.intern(list))
        expect(indexes).toEqual([0, null, 1, 0, 0, 1, 2, 1])
        expect({ indexes, lists: lists.lists }).toEqual(byContent(sequence))
    })

    test('a kept list is a copy, not the list it was given', () => {
        const source = ['a', 'b']
        const lists = new ModifierLists()
        expect(lists.intern(source)).toBe(0)
        expect(lists.lists).toEqual([['a', 'b']])
        expect(lists.lists[0]).not.toBe(source)
    })
})
