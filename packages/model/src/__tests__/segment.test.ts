/**
 * Candidate segmentation follows Tailwind's own `segment()`: quoted runs and escapes are skipped, `()`, `[]`, `{}` nest
 * by their matching closer. The cases are Tailwind's own spellings; the host child (`facts.ts`, `candidate_forms.ts`)
 * and the frontend (`tx.condition()`) split class text by it.
 */
import assert from 'node:assert/strict'
import { describe, test } from 'vitest'
import { segment, separatorPositions } from '../text/segment.ts'

describe('segment', () => {
    test('variants split at top-level colons; brackets and parentheses nest', () => {
        assert.deepEqual(segment('md:hover:p-4', ':'), ['md', 'hover', 'p-4'])
        assert.deepEqual(segment('[&:hover]:p-4', ':'), ['[&:hover]', 'p-4'])
        assert.deepEqual(segment('p-(--x:y)', ':'), ['p-(--x:y)'])
        assert.deepEqual(segment('p-4', ':'), ['p-4'])
    })

    test("a quoted bracket or colon is text: data-[label='[']:x is one variant", () => {
        assert.deepEqual(segment("data-[label='[']:test-pad", ':'), [
            "data-[label='[']",
            'test-pad',
        ])
        assert.deepEqual(segment("data-[label=']']:test-pad", ':'), [
            "data-[label=']']",
            'test-pad',
        ])
        assert.deepEqual(
            segment("[&[aria-label='Open_[_menu']]:test-pad", ':'),
            ["[&[aria-label='Open_[_menu']]", 'test-pad']
        )
        assert.deepEqual(segment('data-[label=":"]:x', ':'), [
            'data-[label=":"]',
            'x',
        ])
        assert.deepEqual(segment("content-['a\\'[b']", ':'), [
            "content-['a\\'[b']",
        ])
    })

    test('a backslash escapes the next character; braces nest; a stray closer is text', () => {
        assert.deepEqual(segment('[&\\:x]:p-4', ':'), ['[&\\:x]', 'p-4'])
        assert.deepEqual(segment('a\\:b:c', ':'), ['a\\:b', 'c'])
        assert.deepEqual(segment('[@media{a:b}]:p-4', ':'), [
            '[@media{a:b}]',
            'p-4',
        ])
        assert.deepEqual(segment('a]:b', ':'), ['a]', 'b'])
        assert.deepEqual(segment('[a)b:c]:d', ':'), ['[a)b:c]', 'd'])
    })

    test('a modifier splits at a top-level slash', () => {
        assert.deepEqual(segment('red-500/50', '/'), ['red-500', '50'])
        assert.deepEqual(segment("[url('a/b')]/50", '/'), [
            "[url('a/b')]",
            '50',
        ])
        assert.deepEqual(separatorPositions('[a/b]/[c/d]', '/'), [5])
    })
})
