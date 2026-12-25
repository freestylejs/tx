import assert from 'node:assert/strict'
import {
    type CatalogueSummary,
    impliedClassProperties,
    type KeyClassGroup,
    keyClassGroups,
    leadGroup,
    longhandKeys,
    summaryClassProperties,
} from '@tailwind-x/model'
import { describe, test } from 'vitest'

// The class groups of a key's generated doc and its example (architecture §5): roots, static classes, and the groups that also
// set other properties, in a total order.

type Row = [
    name: string,
    key: string | null,
    properties?: number | undefined,
    isStatic?: true | undefined,
    target?: string,
]

function summary(
    rows: readonly Row[],
    propertyLists: string[][],
    prefix: string | null = null
): Pick<
    CatalogueSummary,
    'classes' | 'namespaces' | 'prefix' | 'propertyLists'
> {
    return {
        prefix,
        propertyLists,
        namespaces: [
            'w',
            'size',
            'inline',
            'z',
            '-z',
            'text',
            'placeholder',
            'tracking',
            '-tracking',
        ].map((root) => ({
            root,
            groups: [],
            paired: true,
        })),
        classes: rows.map(([name, key, properties, isStatic, target]) => ({
            name,
            key,
            modifiers: null,
            ...(properties === undefined ? {} : { properties }),
            ...(isStatic === undefined ? {} : { static: isStatic }),
            ...(target === undefined ? {} : { target }),
        })),
    }
}

/** A group without its flags, for the tests of order and membership. */
const shape = (groups: readonly KeyClassGroup[] | undefined) =>
    groups?.map(({ label, classes, others }) => ({ label, classes, others }))

const WIDTH: Row[] = [
    ['container', 'width', 1, true],
    ['size-4', 'width', 0],
    ['size-8', 'width', 0],
    ['w-4', 'width'],
    ['w-8', 'width'],
    ['w-1/2', 'width'],
    ['w-auto', 'width', undefined, true],
    ['inline-block', 'display', undefined, true],
    ['inline-4', 'inlineSize'],
    ['block', 'display', undefined, true],
    ['z-10', 'zIndex'],
    ['-z-10', 'zIndex'],
    ['z-20', 'zIndex'],
    ['group', 'utilities', undefined, true],
]
const LISTS = [
    ['width', 'height'],
    ['width', 'maxWidth'],
]

describe('key class groups', () => {
    test('own roots by count, then static classes, then the groups that also set other properties', () => {
        const groups = keyClassGroups(summary(WIDTH, LISTS))
        assert.deepEqual(shape(groups.get('width')), [
            {
                label: 'w-*',
                classes: ['w-1/2', 'w-4', 'w-8', 'w-auto'],
                others: [],
            },
            {
                label: 'size-*',
                classes: ['size-4', 'size-8'],
                others: ['height'],
            },
            {
                label: 'container',
                classes: ['container'],
                others: ['maxWidth'],
            },
        ])
        assert.deepEqual(
            groups.get('zIndex')?.map((group) => group.label),
            ['z-*', '-z-*']
        )
        assert.equal(groups.has('utilities'), false)
    })

    test('a static class joins a root only when a functional class of its key has that root', () => {
        const groups = keyClassGroups(summary(WIDTH, LISTS))
        assert.deepEqual(
            groups.get('display')?.map((group) => group.label),
            ['block', 'inline-block']
        )
        assert.deepEqual(
            groups.get('inlineSize')?.map((group) => group.label),
            ['inline-*']
        )
    })

    test('the theme prefix stays on the labels', () => {
        const groups = keyClassGroups(
            summary(
                [
                    ['tw:w-4', 'width'],
                    ['tw:w-auto', 'width', undefined, true],
                ],
                [],
                'tw'
            )
        )
        assert.deepEqual(shape(groups.get('width')), [
            { label: 'tw:w-*', classes: ['tw:w-4', 'tw:w-auto'], others: [] },
        ])
    })

    test("a class's properties: its list, else its key alone, none without a fact or under utilities", () => {
        const table = summary(WIDTH, LISTS)
        const entry = (name: string) =>
            table.classes.find((item) => item.name === name)!
        assert.deepEqual(summaryClassProperties(table, entry('size-4')), [
            'width',
            'height',
        ])
        assert.deepEqual(summaryClassProperties(table, entry('w-4')), ['width'])
        assert.deepEqual(summaryClassProperties(table, entry('group')), [])
        assert.deepEqual(impliedClassProperties(null), [])
    })

    test('the element before another element, a negative root right after its twin; the lead group', () => {
        const groups = keyClassGroups(
            summary(
                [
                    [
                        'placeholder-red-500',
                        'color',
                        undefined,
                        undefined,
                        '&::placeholder',
                    ],
                    [
                        'placeholder-red-600',
                        'color',
                        undefined,
                        undefined,
                        '&::placeholder',
                    ],
                    [
                        'placeholder-red-700',
                        'color',
                        undefined,
                        undefined,
                        '&::placeholder',
                    ],
                    ['text-red-500', 'color'],
                    ['text-red-600', 'color'],
                    ['-tracking-wide', 'letterSpacing'],
                    ['-tracking-wider', 'letterSpacing'],
                    ['-tracking-widest', 'letterSpacing'],
                    ['tracking-wide', 'letterSpacing'],
                    ['-z-10', 'zIndex'],
                    ['-z-20', 'zIndex'],
                    ['z-10', 'zIndex'],
                ],
                []
            )
        )
        const labels = (key: string) =>
            groups.get(key)?.map((group) => group.label)
        // More placeholder classes, yet the text color of the element leads.
        assert.deepEqual(labels('color'), ['text-*', 'placeholder-*'])
        assert.deepEqual(
            groups.get('color')?.map((group) => group.foreign),
            [false, true]
        )
        assert.deepEqual(labels('letterSpacing'), ['tracking-*', '-tracking-*'])
        assert.deepEqual(labels('zIndex'), ['z-*', '-z-*'])
        assert.equal(
            leadGroup(groups.get('letterSpacing')!)?.label,
            'tracking-*'
        )
        assert.equal(leadGroup(groups.get('color')!)?.label, 'text-*')
    })

    test("longhand keys in the shorthand's order, directions folded", () => {
        assert.deepEqual(longhandKeys('flex'), [
            'flexGrow',
            'flexShrink',
            'flexBasis',
        ])
        assert.deepEqual(longhandKeys('transition'), [
            'transitionProperty',
            'transitionDuration',
            'transitionTimingFunction',
            'transitionDelay',
            'transitionBehavior',
        ])
        assert.deepEqual(longhandKeys('border'), [
            'borderWidth',
            'borderStyle',
            'borderColor',
        ])
        assert.deepEqual(longhandKeys('width'), [])
    })
})
