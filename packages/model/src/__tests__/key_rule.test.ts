import assert from 'node:assert/strict'
import {
    type AuthoringKeyInput,
    authoringKey,
    compareUtf8,
    isGroupPeerMarker,
    isKeyName,
    isLinkValue,
    type KeyDeclaration,
    keyProperties,
    propertyDeclarations,
    propertyKeyName,
    rootValueProperties,
    TX_DIRECTION_GROUPS,
    TX_KEY_WRITING_MODES,
    TX_SHORTHANDS,
    type WritingMode,
} from '@tailwind-x/model'
import { describe, test } from 'vitest'
import { keyLonghandFootprint } from '../keys/writing_modes.ts'

// docs/reference/keys-and-merging.md §3 (keys) and §4.2 (cells): every key
// is a native CSS property.

const css = (property: string): KeyDeclaration => ({ property })
const helper = (property: string, ...readers: string[]): KeyDeclaration => ({
    property,
    readers,
})

const keyOf = (input: Partial<AuthoringKeyInput> & { utility: string }) =>
    authoringKey({
        declarations: [],
        valueProperties: [],
        unmodified: null,
        ...input,
    })

const key = (name: string) => ({ kind: 'key', key: name }) as const

describe('the key rule (§3.1)', () => {
    test('1. a marker goes under utilities', () => {
        assert.deepEqual(keyOf({ utility: 'group' }), {
            kind: 'utilities',
            reason: 'marker',
        })
        assert.deepEqual(keyOf({ utility: 'peer/item' }), {
            kind: 'utilities',
            reason: 'marker',
        })
        assert.equal(isGroupPeerMarker('group/card'), true)
        assert.equal(isGroupPeerMarker('group-hover'), false)
        // A base under a theme prefix keeps it (Tailwind's `prefix(tw)` spelling).
        assert.equal(isGroupPeerMarker('tw:peer'), true)
        assert.equal(isGroupPeerMarker('tw:peer-checked'), false)
    })
    test('2. a modifier stays in its class', () => {
        assert.deepEqual(
            keyOf({
                utility: 'text-sm/6',
                declarations: [css('fontSize'), css('lineHeight')],
                unmodified: key('fontSize'),
            }),
            key('fontSize')
        )
    })
    test('4. properties: CSS order, once each; direction groups fold; vendor names', () => {
        assert.deepEqual(
            keyProperties([
                css('paddingTop'),
                css('paddingInline'),
                css('-webkit-line-clamp'),
                css('-webkit-font-smoothing'),
                css('-moz-osx-font-smoothing'),
                css('fontWidth'),
            ]),
            [
                'padding',
                'lineClamp',
                'WebkitFontSmoothing',
                'MozOsxFontSmoothing',
                'fontStretch',
            ]
        )
    })
    test('4. a helper variable counts as its readers, at its position; an unread one as nothing', () => {
        assert.deepEqual(
            keyProperties([
                helper('--tw-shadow', 'boxShadow'),
                css('boxShadow'),
            ]),
            ['boxShadow']
        )
        assert.deepEqual(
            keyProperties([helper('--tw-font-weight'), css('fontWeight')]),
            ['fontWeight']
        )
        assert.deepEqual(
            keyProperties([
                helper('--tw-outline-style', 'outlineStyle'),
                css('outlineStyle'),
                css('outline'),
                css('outlineOffset'),
            ]),
            ['outlineStyle', 'outline', 'outlineOffset']
        )
        // A property outside the key set counts as nothing.
        assert.deepEqual(keyProperties([css('notAProperty'), css('color')]), [
            'color',
        ])
    })
    test('5. none: utilities', () => {
        assert.deepEqual(
            keyOf({
                utility: '[--card-gap:12px]',
                declarations: [helper('--card-gap')],
            }),
            { kind: 'utilities', reason: 'no-property' }
        )
        assert.deepEqual(
            keyOf({ utility: '[foo-bar:1]', declarations: [css('fooBar')] }),
            { kind: 'utilities', reason: 'no-property' }
        )
    })
    test('5. a project variable some catalog class reads goes under that property', () => {
        assert.deepEqual(
            keyOf({
                utility: '[--card-gap:12px]',
                declarations: [helper('--card-gap', 'gap')],
            }),
            key('gap')
        )
    })
    test('6. one property: that key', () => {
        for (const [utility, declarations, expected] of [
            ['items-center', [css('alignItems')], 'alignItems'],
            ['pt-2', [css('paddingTop')], 'padding'],
            ['ps-2', [css('paddingInlineStart')], 'padding'],
            ['top-0', [css('top')], 'inset'],
            ['gap-x-2', [css('columnGap')], 'gap'],
            [
                'rounded-t-lg',
                [css('borderTopLeftRadius'), css('borderTopRightRadius')],
                'borderRadius',
            ],
            ['overflow-x-auto', [css('overflowX')], 'overflow'],
            ['col-start-2', [css('gridColumnStart')], 'gridColumn'],
            ['border-t-2', [css('borderTopWidth')], 'borderWidth'],
            ['place-items-center', [css('placeItems')], 'placeItems'],
            ['flex-1', [css('flex')], 'flex'],
            ['text-balance', [css('textWrap')], 'textWrap'],
            [
                'font-bold',
                [helper('--tw-font-weight'), css('fontWeight')],
                'fontWeight',
            ],
            [
                'shadow-sm',
                [helper('--tw-shadow', 'boxShadow'), css('boxShadow')],
                'boxShadow',
            ],
            [
                'ring-black',
                [helper('--tw-ring-color', 'boxShadow')],
                'boxShadow',
            ],
            [
                'ring-offset-2',
                [
                    helper('--tw-ring-offset-width', 'boxShadow'),
                    helper('--tw-ring-offset-shadow', 'boxShadow'),
                ],
                'boxShadow',
            ],
            [
                'blur-sm',
                [helper('--tw-blur', 'filter'), css('filter')],
                'filter',
            ],
            [
                'backdrop-blur-sm',
                [
                    helper(
                        '--tw-backdrop-blur',
                        '-webkit-backdrop-filter',
                        'backdropFilter'
                    ),
                    css('-webkit-backdrop-filter'),
                    css('backdropFilter'),
                ],
                'backdropFilter',
            ],
            [
                'from-red-500',
                [
                    helper('--tw-gradient-from', 'backgroundImage'),
                    helper('--tw-gradient-stops', 'backgroundImage'),
                ],
                'backgroundImage',
            ],
            [
                'bg-linear-to-r',
                [
                    helper('--tw-gradient-position', 'backgroundImage'),
                    css('backgroundImage'),
                ],
                'backgroundImage',
            ],
            [
                'space-x-reverse',
                [
                    helper(
                        '--tw-space-x-reverse',
                        'marginInlineEnd',
                        'marginInlineStart'
                    ),
                ],
                'margin',
            ],
            [
                'divide-y',
                [
                    helper(
                        '--tw-divide-y-reverse',
                        'borderBottomWidth',
                        'borderTopWidth'
                    ),
                    css('borderTopWidth'),
                    css('borderBottomWidth'),
                ],
                'borderWidth',
            ],
            [
                'divide-dashed',
                [
                    helper('--tw-border-style', 'borderStyle'),
                    css('borderStyle'),
                ],
                'borderStyle',
            ],
            ['placeholder-gray-400', [css('color')], 'color'],
            [
                'mask-radial-at-bottom',
                [helper('--tw-mask-radial-position', 'maskImage')],
                'maskImage',
            ],
            [
                'select-none',
                [css('-webkit-user-select'), css('userSelect')],
                'userSelect',
            ],
            [
                '[-webkit-text-stroke:1px]',
                [css('-webkit-text-stroke')],
                'WebkitTextStroke',
            ],
            ['[box-shadow:0_0_0_1px_red]', [css('boxShadow')], 'boxShadow'],
            [
                '[border-inline-start:1px_solid]',
                [css('borderInlineStart')],
                'border',
            ],
            [
                '[background-position-x:1px]',
                [css('backgroundPositionX')],
                'backgroundPosition',
            ],
            ['[font-width:50%]', [css('fontWidth')], 'fontStretch'],
        ] as const)
            assert.deepEqual(
                keyOf({ utility, declarations: [...declarations] }),
                key(expected),
                utility
            )
    })
    test('7. several properties one shorthand covers: the one with the fewest longhands', () => {
        assert.deepEqual(
            keyOf({
                utility: 'mask-t-from-50%',
                declarations: [
                    helper('--tw-mask-top', 'maskImage'),
                    css('maskImage'),
                    css('maskComposite'),
                ],
            }),
            key('mask')
        )
        assert.deepEqual(
            keyOf({
                utility: 'recipe',
                declarations: [css('alignItems'), css('justifyItems')],
            }),
            key('placeItems')
        )
        assert.deepEqual(
            keyOf({
                utility: 'frame',
                declarations: [css('borderWidth'), css('borderStyle')],
            }),
            key('border')
        )
    })
    test('7. over generated property sets the key equals the rule as written: every shorthand tried in order', () => {
        // The rule as keys-and-merging §3.1 step 7 states it: the shorthand keys by fewest longhands (then UTF-8), the
        // first that covers every longhand of every property in every writing mode.
        const longhands = (property: string, mode: WritingMode) =>
            new Set(keyLonghandFootprint(property, mode))
        const all = (property: string) =>
            new Set(
                TX_KEY_WRITING_MODES.flatMap((mode) => [
                    ...longhands(property, mode),
                ])
            )
        const shorthands = [
            ...new Set(
                [
                    ...Object.keys(TX_SHORTHANDS),
                    ...Object.keys(TX_DIRECTION_GROUPS),
                ]
                    .map((name) => propertyKeyName(name))
                    .filter((name) => isKeyName(name))
            ),
        ]
            .filter((name) => all(name).size > 1)
            .sort(
                (left, right) =>
                    all(left).size - all(right).size || compareUtf8(left, right)
            )
        const covered = new Map<string, boolean>()
        const covers = (shorthand: string, property: string) => {
            const id = `${shorthand} ${property}`
            let answer = covered.get(id)
            if (answer === undefined) {
                answer = TX_KEY_WRITING_MODES.every((mode) => {
                    const outer = longhands(shorthand, mode)
                    return [...longhands(property, mode)].every((longhand) =>
                        outer.has(longhand)
                    )
                })
                covered.set(id, answer)
            }
            return answer
        }
        const expected = (properties: readonly string[]) =>
            shorthands.find((shorthand) =>
                properties.every((property) => covers(shorthand, property))
            ) ?? properties[0]!
        // Every longhand of a shorthand and every shorthand, in pairs and in seeded triples.
        const names = [
            ...new Set([
                ...shorthands,
                ...Object.values(TX_SHORTHANDS)
                    .flat()
                    .map((name) => propertyKeyName(name)),
            ]),
        ].filter((name) => isKeyName(name))
        let seed = 7
        const next = () => {
            seed = (seed * 1103515245 + 12345) % 2147483648
            return seed % names.length
        }
        const sets: string[][] = []
        for (const left of names)
            for (const right of names)
                if (left !== right) sets.push([left, right])
        for (let n = 0; n < 4000; n += 1)
            sets.push([names[next()]!, names[next()]!, names[next()]!])
        let compared = 0
        for (const set of sets) {
            const declarations = set.map(css)
            const properties = keyProperties(declarations)
            if (properties.length < 2) continue
            compared += 1
            assert.deepEqual(
                keyOf({ utility: 'generated', declarations }),
                key(expected(properties)),
                set.join(' ')
            )
        }
        assert.ok(compared > 5000, `compared ${compared}`)
    })
    test('8. otherwise the lead property: the first value property of its root, else the first property', () => {
        const lineClamp = [
            css('overflow'),
            css('display'),
            css('-webkit-box-orient'),
            css('-webkit-line-clamp'),
        ]
        assert.deepEqual(
            keyOf({
                utility: 'line-clamp-3',
                declarations: lineClamp,
                valueProperties: ['lineClamp'],
            }),
            key('lineClamp')
        )
        assert.deepEqual(
            keyOf({
                utility: 'size-4',
                declarations: [css('width'), css('height')],
                valueProperties: ['height', 'width'],
            }),
            key('width')
        )
        for (const [utility, properties, expected] of [
            [
                'truncate',
                ['overflow', 'textOverflow', 'whiteSpace'],
                'overflow',
            ],
            ['container', ['width', 'maxWidth'], 'width'],
            ['break-normal', ['overflowWrap', 'wordBreak'], 'overflowWrap'],
            [
                'sr-only',
                [
                    'position',
                    'width',
                    'height',
                    'padding',
                    'margin',
                    'overflow',
                    'clip',
                    'whiteSpace',
                    'borderWidth',
                ],
                'position',
            ],
            [
                'antialiased',
                ['-webkit-font-smoothing', '-moz-osx-font-smoothing'],
                'WebkitFontSmoothing',
            ],
        ] as const)
            assert.deepEqual(
                keyOf({ utility, declarations: properties.map(css) }),
                key(expected),
                utility
            )
        assert.deepEqual(
            keyOf({
                utility: 'outline-hidden',
                declarations: [
                    css('outlineStyle'),
                    css('outline'),
                    css('outlineOffset'),
                ],
                valueProperties: ['outlineColor', 'outlineWidth'],
            }),
            key('outlineStyle')
        )
    })
    test('every key is in the key set', () => {
        for (const name of [
            'boxShadow',
            'WebkitFontSmoothing',
            'MozOsxFontSmoothing',
            'WebkitBoxOrient',
            'WebkitTextStroke',
            'lineClamp',
        ])
            assert.equal(isKeyName(name), true, name)
    })
})

describe('the value properties of a root (§3.1 step 8)', () => {
    const declared = (record: Record<string, string>) =>
        propertyDeclarations(
            Object.entries(record).map(([property, value]) => ({
                property,
                value,
                readers: [],
            }))
        )
    test('properties two or more classes set, and every two declare differently', () => {
        const clamp = (n: string) =>
            declared({
                overflow: 'hidden',
                display: '-webkit-box',
                '-webkit-box-orient': 'vertical',
                '-webkit-line-clamp': n,
            })
        // line-clamp-none is a value class on 4.3.x: it declares every
        // property differently, but 3 and 4 declare three of them alike.
        const none = declared({
            overflow: 'visible',
            display: 'block',
            '-webkit-box-orient': 'horizontal',
            '-webkit-line-clamp': 'unset',
        })
        assert.deepEqual(rootValueProperties([clamp('3'), clamp('4'), none]), [
            'lineClamp',
        ])
        assert.deepEqual(
            rootValueProperties([
                declared({ width: '1rem', height: '1rem' }),
                declared({ width: '2rem', height: '2rem' }),
            ]),
            ['height', 'width']
        )
        // outline-2, outline-4, outline-red-500, outline-blue-500.
        assert.deepEqual(
            rootValueProperties([
                declared({ outlineWidth: '2px' }),
                declared({ outlineWidth: '4px' }),
                declared({ outlineColor: 'red' }),
                declared({ outlineColor: 'blue' }),
            ]),
            ['outlineColor', 'outlineWidth']
        )
    })
    test('a root with fewer than two classes of a property has none of it', () => {
        assert.deepEqual(rootValueProperties([declared({ width: '1px' })]), [])
        assert.deepEqual(rootValueProperties([]), [])
    })
    test('a helper variable is declared under each of its readers', () => {
        const blur = (value: string) =>
            propertyDeclarations([
                { property: '--tw-blur', value, readers: ['filter'] },
                { property: 'filter', value: 'var(--tw-blur,)', readers: [] },
            ])
        assert.deepEqual(blur('blur(8px)').get('filter'), [
            '--tw-blur:blur(8px)',
            'filter:var(--tw-blur,)',
        ])
        assert.deepEqual(
            rootValueProperties([blur('blur(8px)'), blur('blur(4px)')]),
            ['filter']
        )
    })
})

describe('links', () => {
    const isHelper = (name: string) => name.startsWith('--tw-')
    test('a value that only reads helper variables is a link', () => {
        assert.equal(
            isLinkValue('var(--tw-inset-shadow), var(--tw-shadow)', isHelper),
            true
        )
        assert.equal(
            isLinkValue('var(--tw-blur,) var(--tw-brightness,)', isHelper),
            true
        )
        assert.equal(
            isLinkValue('linear-gradient(var(--tw-gradient-stops))', isHelper),
            true
        )
        assert.equal(
            isLinkValue(
                'var(--tw-gradient-via-stops, var(--tw-gradient-position), var(--tw-gradient-from))',
                isHelper
            ),
            true
        )
    })
    test('a literal, a theme variable or no variable is no link', () => {
        assert.equal(
            isLinkValue(
                '0 0 0 calc(1px + var(--tw-ring-offset-width))',
                isHelper
            ),
            false
        )
        assert.equal(isLinkValue('blur(var(--blur-sm))', isHelper), false)
        assert.equal(
            isLinkValue('translateZ(0) var(--tw-rotate-x)', isHelper),
            false
        )
        assert.equal(isLinkValue('intersect', isHelper), false)
        assert.equal(isLinkValue('', isHelper), false)
    })
})
