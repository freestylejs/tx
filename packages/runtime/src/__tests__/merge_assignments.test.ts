import assert from 'node:assert/strict'
import {
    CLASS_IMPORTANT,
    CLASS_UNCERTIFIED,
    CLASS_NARROWABLE,
    CLASS_NARROWER,
} from '../cells.ts'
import {
    type MergeAssignment,
    type MergeClass,
    mergeAssignments,
} from '@tailwind-x/runtime/merge'
import { describe, test } from 'vitest'

// docs/reference/keys-and-merging.md §4: last write wins, class by class.

const CERTIFIED = CLASS_NARROWER | CLASS_NARROWABLE
const SIDES = ['Top', 'Right', 'Bottom', 'Left'] as const
const sides = (stem: string, suffix = '') =>
    SIDES.map((side) => `${stem}${side}${suffix}`)

const cls = (
    candidate: string,
    cells: readonly string[],
    flags: number = CERTIFIED
): MergeClass => [candidate, cells, flags]

// Cells as `@tailwind-x/model` computes them (§4.2).
const C = {
    p4: cls('p-4', sides('padding')),
    pt2: cls('pt-2', ['paddingTop']),
    p4Important: cls('p-4!', sides('padding'), CERTIFIED | CLASS_IMPORTANT),
    // padding-inline-start: a different physical side in each writing mode.
    ps2: cls('ps-2', [
        'paddingLeft@0',
        'paddingRight@1',
        'paddingTop@2',
        'paddingBottom@3',
        'paddingTop@4',
        'paddingBottom@5',
    ]),
    pl2: cls('pl-2', ['paddingLeft']),
    placeItemsCenter: cls('place-items-center', ['alignItems', 'justifyItems']),
    itemsStart: cls('items-start', ['alignItems']),
    size4: cls('size-4', ['width', 'height']),
    w8: cls('w-8', ['width']),
    w4: cls('w-4', ['width']),
    h2: cls('h-2', ['height']),
    lineClamp3: cls('line-clamp-3', [
        'overflowX',
        'overflowY',
        'display',
        'WebkitBoxOrient',
        'lineClamp',
    ]),
    flex: cls('flex', ['display']),
    truncate: cls('truncate', [
        'overflowX',
        'overflowY',
        'textOverflow',
        'whiteSpaceCollapse',
        'textWrapMode',
    ]),
    overflowXAuto: cls('overflow-x-auto', ['overflowX']),
    textBalance: cls('text-balance', ['textWrapMode', 'textWrapStyle']),
    whitespacePre: cls('whitespace-pre', [
        'whiteSpaceCollapse',
        'textWrapMode',
    ]),
    textSm6: cls('text-sm/6', ['fontSize', 'lineHeight']),
    textLg: cls('text-lg', ['fontSize']),
    leading8: cls('leading-8', ['--tw-leading', 'lineHeight']),
    srOnly: cls('sr-only', [
        'position',
        'width',
        'height',
        ...sides('padding'),
        ...sides('margin'),
        'overflowX',
        'overflowY',
        'clipPath',
        'whiteSpaceCollapse',
        'textWrapMode',
        ...sides('border', 'Width'),
    ]),
    shadowSm: cls('shadow-sm', ['--tw-shadow', 'boxShadow~']),
    shadowLg: cls('shadow-lg', ['--tw-shadow', 'boxShadow~']),
    ring1: cls('ring-1', ['--tw-ring-shadow', 'boxShadow~']),
    ringBlack: cls('ring-black/5', ['--tw-ring-color']),
    rawBoxShadow: cls('[box-shadow:0_0_0_1px_red]', ['boxShadow'], 0),
    fromRed: cls('from-red-500', [
        '--tw-gradient-from',
        '--tw-gradient-stops~',
    ]),
    viaBlue: cls('via-blue-500', [
        '--tw-gradient-via',
        '--tw-gradient-via-stops~',
        '--tw-gradient-stops~',
    ]),
    group: cls('group', []),
}

// A foreign target is part of the path (§4.1, §4.2): the children of
// space-x-4 and divide-y.
const CHILDREN = ':where(& > :not(:last-child))'
const children = (name: string) =>
    `${JSON.stringify([`@${CHILDREN}`])}\u001f${name}`

const at = (
    key: string | null,
    classes: readonly MergeClass[],
    origin?: string
): MergeAssignment =>
    origin === undefined ? [key, classes] : [key, classes, origin]

/** The surviving candidates of assignments merged in write order. */
const merged = (...assignments: MergeAssignment[]): string =>
    mergeAssignments(assignments)
        .flatMap((assignment) => assignment[1].map((value) => value[0]))
        .join(' ')

describe('rule 1: the same key is replaced whole', () => {
    test('padding: pt-2 replaces padding: p-4', () => {
        assert.equal(
            merged(at('padding', [C.p4]), at('padding', [C.pt2])),
            'pt-2'
        )
    })
    test('a bundle keeps both, and is replaced as one', () => {
        assert.equal(merged(at('padding', [C.p4, C.pt2])), 'p-4 pt-2')
        assert.equal(
            merged(at('padding', [C.p4, C.pt2]), at('padding', [C.pl2])),
            'pl-2'
        )
    })
    test('keys at different paths never interact', () => {
        assert.equal(
            merged(
                at('padding', [C.p4]),
                at('["hover"]\u001fpadding', [
                    cls('hover:pt-2', ['["hover"]\u001fpaddingTop']),
                ])
            ),
            'p-4 hover:pt-2'
        )
    })
})

describe('§1 rules 2–4: shared properties across keys', () => {
    test('placeItems then alignItems: narrowed, both stay', () => {
        assert.equal(
            merged(
                at('placeItems', [C.placeItemsCenter]),
                at('alignItems', [C.itemsStart])
            ),
            'place-items-center items-start'
        )
    })
    test('alignItems then placeItems: removed', () => {
        assert.equal(
            merged(
                at('alignItems', [C.itemsStart]),
                at('placeItems', [C.placeItemsCenter])
            ),
            'place-items-center'
        )
    })
    test('width: size-4 then height: h-2 keeps the width; a later width replaces size-4', () => {
        assert.equal(
            merged(at('width', [C.size4]), at('height', [C.h2])),
            'size-4 h-2'
        )
        assert.equal(
            merged(
                at('width', [C.size4]),
                at('height', [C.h2]),
                at('width', [C.w8])
            ),
            'h-2 w-8'
        )
    })
    test('width: size-4 then width: w-8 is the same key', () => {
        assert.equal(merged(at('width', [C.size4]), at('width', [C.w8])), 'w-8')
        assert.equal(merged(at('width', [C.size4, C.w8])), 'size-4 w-8')
    })
    test('a replaced narrower still counts toward the full cover', () => {
        const itemsEnd = cls('items-end', ['alignItems'])
        const justifyStart = cls('justify-items-start', ['justifyItems'])
        assert.equal(
            merged(
                at('placeItems', [C.placeItemsCenter]),
                at('alignItems', [C.itemsStart]),
                at('alignItems', [itemsEnd]),
                at('justifyItems', [justifyStart])
            ),
            'items-end justify-items-start'
        )
    })
    test('height then width: size-4: removed', () => {
        assert.equal(
            merged(at('height', [C.h2]), at('width', [C.size4])),
            'size-4'
        )
    })
    test('lineClamp then display keeps the clamp', () => {
        assert.equal(
            merged(at('lineClamp', [C.lineClamp3]), at('display', [C.flex])),
            'line-clamp-3 flex'
        )
    })
    test('overflow: truncate then whiteSpace: whitespace-pre: narrowed', () => {
        assert.equal(
            merged(
                at('overflow', [C.truncate]),
                at('whiteSpace', [C.whitespacePre])
            ),
            'truncate whitespace-pre'
        )
    })
    test('overflow: truncate then overflow: overflow-x-auto is the same key', () => {
        assert.equal(
            merged(
                at('overflow', [C.truncate]),
                at('overflow', [C.overflowXAuto])
            ),
            'overflow-x-auto'
        )
    })
    test('truncate then text-balance: removed, text-balance also sets text-wrap-style', () => {
        assert.equal(
            merged(
                at('overflow', [C.truncate]),
                at('textWrap', [C.textBalance])
            ),
            'text-balance'
        )
    })
    test('whitespace-pre then text-balance: removed', () => {
        assert.equal(
            merged(
                at('whiteSpace', [C.whitespacePre]),
                at('textWrap', [C.textBalance])
            ),
            'text-balance'
        )
    })
    test('text-sm/6 then leading-8: narrowed although leading-8 writes --tw-leading', () => {
        assert.equal(
            merged(at('fontSize', [C.textSm6]), at('lineHeight', [C.leading8])),
            'text-sm/6 leading-8'
        )
    })
    test('fontSize text-sm/6 then text-lg: same key', () => {
        assert.equal(
            merged(at('fontSize', [C.textSm6]), at('fontSize', [C.textLg])),
            'text-lg'
        )
    })
    test('sr-only then p-4: narrowed; sr-only! then p-4: removed', () => {
        assert.equal(
            merged(at('position', [C.srOnly]), at('padding', [C.p4])),
            'sr-only p-4'
        )
        const important = cls(
            'sr-only!',
            C.srOnly[1],
            CERTIFIED | CLASS_IMPORTANT
        )
        assert.equal(
            merged(at('position', [important]), at('padding', [C.p4])),
            'p-4'
        )
    })
    test('a later important class beats an earlier normal one without certification', () => {
        const uncertified = cls('size-4', C.size4[1], 0)
        const h2Important = cls('h-2!', ['height'], CLASS_IMPORTANT)
        assert.equal(
            merged(at('width', [uncertified]), at('height', [h2Important])),
            'size-4 h-2!'
        )
    })
    test('heterogeneous priority refuses narrowing before the importance shortcut', () => {
        const wider = cls(
            'mixed-size',
            C.size4[1],
            CERTIFIED | CLASS_UNCERTIFIED
        )
        const narrower = cls(
            'mixed-height',
            ['height'],
            CERTIFIED | CLASS_UNCERTIFIED
        )
        const important = cls('h-2!', ['height'], CERTIFIED | CLASS_IMPORTANT)
        assert.equal(
            merged(at('width', [wider]), at('height', [important])),
            'h-2!'
        )
        assert.equal(
            merged(at('width', [C.size4]), at('height', [narrower])),
            'mixed-height'
        )
        assert.equal(
            merged(at('width', [wider]), at('width', [C.size4])),
            'size-4'
        )
    })
    test('without both certification flags, narrowing falls back to removal', () => {
        assert.equal(
            merged(
                at('width', [cls('size-4', C.size4[1], CLASS_NARROWER)]),
                at('height', [C.h2])
            ),
            'h-2'
        )
        assert.equal(
            merged(
                at('width', [C.size4]),
                at('height', [cls('h-2', ['height'], CLASS_NARROWABLE)])
            ),
            'h-2'
        )
    })
    test('a later class equal in cells is no narrowing', () => {
        // A project recipe whose first property is height (§3.1 step 8).
        const recipe = cls('card', ['height', 'width'])
        assert.equal(
            merged(at('height', [recipe]), at('width', [C.size4])),
            'size-4'
        )
    })
})

describe('writing modes', () => {
    test('a logical side narrows a class that sets every side in every mode', () => {
        assert.equal(
            merged(at('position', [C.srOnly]), at('padding', [C.ps2])),
            'sr-only ps-2'
        )
    })
    test('a physical side does not cover a logical side', () => {
        // A project recipe whose first property is color.
        const recipe = cls('ps-recipe', ['color', ...C.ps2[1]])
        assert.equal(
            merged(at('color', [recipe]), at('padding', [C.pl2])),
            'pl-2'
        )
    })
})

describe('layered properties and links', () => {
    test('links and direct writes meet only in a shared physical mode', () => {
        const pair = (a: MergeClass, b: MergeClass) =>
            merged(at('a', [a]), at('b', [b]))
        for (let mode = 0; mode < 6; mode += 1) {
            const linked = cls('linked', [`width@${mode}~`], 0)
            const direct = cls('direct', [`width@${mode}`], 0)
            const other = cls('other', [`width@${(mode + 1) % 6}`], 0)
            const layer = cls('layer', [`width@${mode}~`], 0)
            assert.equal(pair(linked, direct), 'direct')
            assert.equal(pair(direct, linked), 'linked')
            assert.equal(pair(linked, other), 'linked other')
            assert.equal(pair(linked, layer), 'linked layer')
        }
        const mixed = cls('mixed', ['width~', 'width@0'], 0)
        assert.equal(pair(mixed, cls('link0', ['width@0~'], 0)), 'link0')
        assert.equal(pair(mixed, cls('link1', ['width@1~'], 0)), 'mixed link1')
    })
    test('box-shadow layers are one key: a bundle keeps them, a later write replaces it whole', () => {
        const layers = at('boxShadow', [C.shadowSm, C.ring1, C.ringBlack])
        assert.equal(merged(layers), 'shadow-sm ring-1 ring-black/5')
        assert.equal(merged(layers, at('boxShadow', [C.shadowLg])), 'shadow-lg')
        assert.equal(
            merged(layers, at('boxShadow', [C.rawBoxShadow])),
            '[box-shadow:0_0_0_1px_red]'
        )
    })
    test('two links of one property at different keys keep each other', () => {
        // A project recipe led by padding that also links box-shadow.
        const card = cls('card', [
            ...sides('padding'),
            '--tw-shadow',
            'boxShadow~',
        ])
        assert.equal(
            merged(at('padding', [card]), at('boxShadow', [C.ring1])),
            'card ring-1'
        )
    })
    test('a link meets a direct write of its property: removed, in both orders', () => {
        const bgLinear = cls('bg-linear-to-r', [
            '--tw-gradient-position',
            'backgroundImage~',
        ])
        const rawBackground = cls(
            '[background:red]',
            [
                'backgroundColor',
                'backgroundImage',
                'backgroundPositionX',
                'backgroundPositionY',
            ],
            0
        )
        assert.equal(
            merged(
                at('backgroundImage', [bgLinear]),
                at('background', [rawBackground])
            ),
            '[background:red]'
        )
        assert.equal(
            merged(
                at('background', [rawBackground]),
                at('backgroundImage', [bgLinear])
            ),
            'bg-linear-to-r'
        )
    })
    test('gradient stops in one bundle compose through their linked stops', () => {
        assert.equal(
            merged(at('backgroundImage', [C.fromRed, C.viaBlue])),
            'from-red-500 via-blue-500'
        )
    })
})

describe('targets', () => {
    const spaceX4 = cls('space-x-4', [
        children('--tw-space-x-reverse'),
        ...['marginLeft@0', 'marginRight@0'].map(children),
    ])
    const spaceY2 = cls('space-y-2', [
        children('--tw-space-y-reverse'),
        ...['marginTop@0', 'marginBottom@0'].map(children),
    ])
    test("the children's margin never replaces the element's", () => {
        assert.equal(
            merged(
                at(children('margin'), [spaceX4]),
                at('margin', [cls('m-2', sides('margin'))])
            ),
            'space-x-4 m-2'
        )
    })
    test('the same key at the same target is replaced whole', () => {
        assert.equal(
            merged(
                at(children('margin'), [spaceX4]),
                at(children('margin'), [spaceY2])
            ),
            'space-y-2'
        )
        assert.equal(
            merged(at(children('margin'), [spaceX4, spaceY2])),
            'space-x-4 space-y-2'
        )
    })
})

describe('origins, markers and order', () => {
    test('classes of another stylesheet never narrow', () => {
        assert.equal(
            merged(
                at('placeItems', [C.placeItemsCenter], 'pkg:@acme/ui'),
                at('alignItems', [C.itemsStart])
            ),
            'items-start'
        )
        assert.equal(
            merged(
                at('padding', [C.p4], 'pkg:@acme/ui'),
                at('padding', [C.pt2])
            ),
            'pt-2'
        )
    })
    test('markers only append', () => {
        assert.equal(
            merged(
                at(null, [C.group]),
                at('padding', [C.p4]),
                at(null, [C.group])
            ),
            'group p-4 group'
        )
    })
    test('merging a merged sequence again changes nothing', () => {
        const once = mergeAssignments([
            at('width', [C.size4]),
            at('height', [C.h2]),
            at('placeItems', [C.placeItemsCenter]),
            at('alignItems', [C.itemsStart]),
            at('overflow', [C.truncate]),
            at('textWrap', [C.textBalance]),
        ])
        assert.deepEqual(mergeAssignments(once), once)
    })
    test('an assignment whose classes all survive is returned as given', () => {
        const kept = at('padding', [C.p4, C.pt2])
        const [first] = mergeAssignments([kept])
        assert.equal(first, kept)
    })
})

describe('survivors', () => {
    test('disjoint cells and markers never remove each other', () => {
        assert.equal(
            merged(
                at('padding', [C.p4]),
                at(null, [C.group]),
                at('margin', [cls('m-2', sides('margin'))])
            ),
            'p-4 group m-2'
        )
    })
    test('an assignment that loses some classes keeps the rest, its key and its origin; one that loses all is dropped', () => {
        const wide = cls('wide', ['width', 'color'], 0)
        const recipe = at('k.recipe', [wide, C.h2], 'pkg:@acme/ui')
        const only = at('k.only', [cls('only', ['width'], 0)])
        const later = at('width', [cls('w-8', ['width'], 0)])
        assert.deepEqual(mergeAssignments([recipe, only, later]), [
            ['k.recipe', [C.h2], 'pkg:@acme/ui'],
            later,
        ])
    })
    test('survivors stay in write order', () => {
        const result = mergeAssignments([
            at('a', [cls('a1', ['a'], 0)]),
            at(null, [cls('v', [], 0)]),
            at('b', [cls('b1', ['b'], 0)]),
            at('a', [cls('a2', ['a'], 0)]),
            at('c', [cls('c1', ['b', 'c'], 0)]),
        ])
        assert.deepEqual(
            result.map((assignment) => assignment[1][0]![0]),
            ['v', 'a2', 'c1']
        )
    })
})

describe('§4.4 rows: a gradient bundle and a utilities array', () => {
    // Cells as `@tailwind-x/model` computes them on Tailwind 4.x (§4.2): each stop
    // writes its own helper variable and links --tw-gradient-stops.
    const bgLinear = cls('bg-linear-to-r', [
        '--tw-gradient-position',
        'backgroundImage~',
    ])
    const from = cls('from-red-500', [
        '--tw-gradient-from',
        '--tw-gradient-stops~',
    ])
    const via = cls('via-white', [
        '--tw-gradient-stops~',
        '--tw-gradient-via',
        '--tw-gradient-via-stops~',
    ])
    const to = cls('to-blue-500', ['--tw-gradient-stops~', '--tw-gradient-to'])

    test('backgroundImage: one bundle keeps every stop; a later write of the key replaces it whole', () => {
        const gradient = at('backgroundImage', [bgLinear, from, via, to])
        assert.equal(
            merged(gradient),
            'bg-linear-to-r from-red-500 via-white to-blue-500'
        )
        assert.equal(
            merged(
                gradient,
                at('backgroundImage', [cls('from-green-500', from[1])])
            ),
            'from-green-500'
        )
    })

    test('the classes of one utilities array are one write; a later class removes only what it shares (§4.7)', () => {
        const gap12 = cls('[--card-gap:12px]', ['--card-gap'], 0)
        const pad8 = cls('[--card-pad:8px]', ['--card-pad'], 0)
        const array = at('utilities.[--card-gap:12px] [--card-pad:8px]', [
            gap12,
            pad8,
        ])
        assert.equal(merged(array), '[--card-gap:12px] [--card-pad:8px]')
        assert.equal(
            merged(
                array,
                at('utilities.[--card-gap:16px]', [
                    cls('[--card-gap:16px]', ['--card-gap'], 0),
                ])
            ),
            '[--card-pad:8px] [--card-gap:16px]'
        )
        assert.equal(
            merged(array, at('color', [cls('text-red-500', ['color'])])),
            '[--card-gap:12px] [--card-pad:8px] text-red-500'
        )
    })
})
