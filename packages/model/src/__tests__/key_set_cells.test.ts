import assert from 'node:assert/strict'
import {
    assignmentKey,
    canonicalProperty,
    classCells,
    cssInJsName,
    declarationCells,
    isKeyName,
    keyArbitraryProperties,
    longhandFootprint,
    mdnPropertyDocs,
    propertyKeyName,
    TX_CSS_PROPERTIES,
    TX_CSS_PROPERTIES_SOURCE,
    TX_CSS_PROPERTY_ADDITIONS,
    TX_KEY_NAMES,
    unionCells,
} from '@tailwind-x/model'
import {
    mdnCssProperties,
    mdnDataVersion,
    mdnPropertyEntry,
} from './support/mdn.ts'
import { describe, test } from 'vitest'

// docs/reference/keys-and-merging.md §3 (keys) and §4.2 (cells): every key
// is a native CSS property.

const key = (name: string) => ({ kind: 'key', key: name }) as const

describe('cells', () => {
    test('a frozen single footprint shares its canonical union without trusting arbitrary arrays', () => {
        const declaration = { property: 'inlineSize', link: true }
        const footprint = declarationCells(declaration)
        const union = classCells([declaration])
        assert.equal(classCells([declaration]), union)
        assert.equal(unionCells([footprint]), union)
        assert.ok(Object.isFrozen(union))

        const mixed = Object.freeze(['width~', 'width@0', 'width@0'])
        const normalized = unionCells([mixed])
        assert.deepEqual(normalized, [
            'width@0',
            'width@1~',
            'width@2~',
            'width@3~',
            'width@4~',
            'width@5~',
        ])
        assert.equal(unionCells([mixed]), normalized)
        const mutable = ['width~']
        assert.deepEqual(unionCells([mutable]), ['width~'])
        mutable.push('width')
        assert.deepEqual(unionCells([mutable]), ['width'])
    })
    test('a shorthand covers its physical longhands', () => {
        assert.deepEqual(
            declarationCells({ property: 'padding', link: false }),
            ['paddingBottom', 'paddingLeft', 'paddingRight', 'paddingTop']
        )
        assert.deepEqual(
            declarationCells({ property: 'placeItems', link: false }),
            ['alignItems', 'justifyItems']
        )
        assert.deepEqual(
            declarationCells({ property: 'whiteSpace', link: false }),
            ['textWrapMode', 'whiteSpaceCollapse']
        )
    })
    test('all resets every modelled physical property except its CSS exceptions', () => {
        const reset = new Set(
            declarationCells({ property: 'all', link: false })
        )
        for (const property of TX_CSS_PROPERTIES) {
            if (['all', 'direction', 'unicode-bidi'].includes(property))
                continue
            const cells = declarationCells({
                property: canonicalProperty(property),
                link: false,
            })
            for (const cell of cells)
                assert.ok(reset.has(cell.split('@')[0] ?? cell), property)
        }
        for (const property of ['all', 'direction', 'unicodeBidi', '--local'])
            assert.ok(!reset.has(property), property)
    })
    test('a logical side gets one cell per writing mode', () => {
        assert.deepEqual(
            declarationCells({ property: 'paddingInlineStart', link: false }),
            [
                'paddingBottom@3',
                'paddingBottom@5',
                'paddingLeft@0',
                'paddingRight@1',
                'paddingTop@2',
                'paddingTop@4',
            ]
        )
        assert.deepEqual(
            declarationCells({ property: 'paddingInline', link: false }),
            [
                'paddingBottom@2',
                'paddingBottom@3',
                'paddingBottom@4',
                'paddingBottom@5',
                'paddingLeft@0',
                'paddingLeft@1',
                'paddingRight@0',
                'paddingRight@1',
                'paddingTop@2',
                'paddingTop@3',
                'paddingTop@4',
                'paddingTop@5',
            ]
        )
    })
    test('an arbitrary border covers every side and resets its image', () => {
        const cells = declarationCells({ property: 'border', link: false })
        assert.equal(cells.length, 17)
        assert.ok(cells.includes('borderImageSource'))
        assert.ok(cells.includes('borderImageSlice'))
        assert.ok(cells.includes('borderImageWidth'))
        assert.ok(cells.includes('borderImageOutset'))
        assert.ok(cells.includes('borderImageRepeat'))
    })
    test('links and helper variables', () => {
        assert.deepEqual(
            classCells([
                { property: '--tw-shadow', link: false },
                { property: 'boxShadow', link: true },
            ]),
            ['--tw-shadow', 'boxShadow~']
        )
        assert.deepEqual(
            classCells([
                { property: 'boxShadow', link: true },
                { property: 'boxShadow', link: false },
            ]),
            ['boxShadow']
        )
    })
    test('links expand the same physical footprint as direct declarations', () => {
        for (const property of [
            'inlineSize',
            'blockSize',
            'minInlineSize',
            'maxBlockSize',
            'paddingInlineStart',
            'font',
            'fontVariant',
            'border',
        ]) {
            assert.deepEqual(
                declarationCells({ property, link: true }),
                declarationCells({ property, link: false }).map(
                    (cell) => cell + '~'
                )
            )
        }
        assert.deepEqual(
            classCells([
                { property: 'inlineSize', link: true },
                { property: 'width', link: false },
            ]),
            ['height@2~', 'height@3~', 'height@4~', 'height@5~', 'width']
        )
        assert.deepEqual(
            classCells([
                { property: 'width', link: true },
                { property: 'inlineSize', link: false },
            ]),
            [
                'height@2',
                'height@3',
                'height@4',
                'height@5',
                'width@0',
                'width@1',
                'width@2~',
                'width@3~',
                'width@4~',
                'width@5~',
            ]
        )
    })
    test('a vendor name and its standard property share one cell; a vendor-only one keeps its prefix', () => {
        assert.deepEqual(
            classCells([
                {
                    property: canonicalProperty('-webkit-backdrop-filter'),
                    link: true,
                },
                { property: 'backdropFilter', link: true },
            ]),
            ['backdropFilter~']
        )
        assert.deepEqual(
            classCells([
                {
                    property: canonicalProperty('-webkit-font-smoothing'),
                    link: false,
                },
                {
                    property: canonicalProperty('-moz-osx-font-smoothing'),
                    link: false,
                },
            ]),
            ['MozOsxFontSmoothing', 'WebkitFontSmoothing']
        )
    })
})

describe('the key set (§3.5)', () => {
    test('the spec property table is the pinned mdn-data release plus the listed additions', () => {
        assert.equal(TX_CSS_PROPERTIES_SOURCE, `mdn-data@${mdnDataVersion()}`)
        // Exactly the obsolete or vendor-only properties a core class
        // declares that the release lacks (obligation 1 checks them on both
        // edges).
        assert.deepEqual(TX_CSS_PROPERTY_ADDITIONS, [
            '-moz-osx-font-smoothing',
            '-webkit-box-orient',
            '-webkit-font-smoothing',
            'clip',
            'font-stretch',
        ])
        assert.deepEqual(
            TX_CSS_PROPERTIES,
            [...mdnCssProperties(), ...TX_CSS_PROPERTY_ADDITIONS].sort()
        )
        // The prefixed properties MDN lists without an unprefixed name.
        assert.deepEqual(
            mdnCssProperties().filter((property) => property.startsWith('-')),
            [
                '-webkit-text-fill-color',
                '-webkit-text-stroke',
                '-webkit-text-stroke-color',
                '-webkit-text-stroke-width',
            ]
        )
        assert.equal(TX_CSS_PROPERTIES.length, 541)
        assert.equal(
            TX_CSS_PROPERTIES.some((property) => property.startsWith('--')),
            false
        )
    })
    test("every property's vendored status and page are the pinned release's", () => {
        const differing = TX_CSS_PROPERTIES.filter(
            (property) =>
                JSON.stringify(mdnPropertyDocs(property)) !==
                JSON.stringify(mdnPropertyEntry(property))
        )
        assert.deepEqual(differing, [])
        const count = (status: string) =>
            TX_CSS_PROPERTIES.filter(
                (property) => mdnPropertyDocs(property).status === status
            ).length
        assert.deepEqual(
            [count('standard'), count('experimental'), count('obsolete')],
            [496, 40, 2]
        )
        assert.equal(
            TX_CSS_PROPERTIES.filter(
                (property) => mdnPropertyDocs(property).url === null
            ).length,
            20
        )
    })
    test('the key set is the table, directions folded, and utilities', () => {
        assert.deepEqual(
            TX_KEY_NAMES,
            [
                ...new Set([
                    'utilities',
                    ...TX_CSS_PROPERTIES.map((property) =>
                        propertyKeyName(property)
                    ),
                ]),
            ].sort((left, right) =>
                Buffer.compare(Buffer.from(left), Buffer.from(right))
            )
        )
        for (const name of [
            'utilities',
            'border',
            'outline',
            'boxShadow',
            'scrollbarGutter',
            'padding',
            'inset',
            'backdropFilter',
            'fontStretch',
            'backgroundPosition',
            'WebkitFontSmoothing',
            'MozOsxFontSmoothing',
            'WebkitBoxOrient',
            'WebkitTextStroke',
            'WebkitTextFillColor',
            'clip',
        ])
            assert.equal(isKeyName(name), true, name)
    })
    test('a direction, a made-up name and names that are no CSS property are not keys (TX1209)', () => {
        for (const name of [
            'paddingTop',
            'top',
            'borderTop',
            'borderInlineStart',
            'marginX',
            'overflowInline',
            'overscrollBehaviorBlock',
            'backgroundPositionX',
            'fontWidth',
            'card',
            // Not keys, with no alias.
            'size',
            'space',
            'shadow',
            'shadowColor',
            'insetShadow',
            'ring',
            'ringColor',
            'ringOffset',
            'blur',
            'dropShadow',
            'gradientFrom',
            'gradientVia',
            'divideWidth',
            'divideColor',
            'divideStyle',
            'placeholderColor',
            'textShadowColor',
            'fontSmoothing',
            'backdropBlur',
        ])
            assert.equal(isKeyName(name), false, name)
    })
    test('no directional property is a key, except the listed non-box suffixes', () => {
        // Their Start/End suffix is not a box direction: an animation or
        // trigger range, a marker position, an interest delay.
        const ALLOWED = new Set([
            'animationRangeEnd',
            'animationRangeStart',
            'interestDelayEnd',
            'interestDelayStart',
            'markerEnd',
            'markerStart',
            'timelineTriggerActivationRangeEnd',
            'timelineTriggerActivationRangeStart',
            'timelineTriggerActiveRangeEnd',
            'timelineTriggerActiveRangeStart',
        ])
        const directional = TX_CSS_PROPERTIES.map(cssInJsName).filter(
            (property) =>
                /(?:Top|Right|Bottom|Left|X|Y|Inline|Block|Start|End)$/u.test(
                    property
                )
        )
        assert.deepEqual(
            directional.filter((property) => isKeyName(property)).sort(),
            [...ALLOWED].sort()
        )
        for (const side of ['top', 'right', 'bottom', 'left'])
            assert.equal(isKeyName(side), false, side)
    })
    test('the vendor rule: the standard name when the table has it, else the prefixed name in CSS-in-JS', () => {
        assert.equal(
            canonicalProperty('-webkit-text-stroke'),
            'WebkitTextStroke'
        )
        assert.equal(canonicalProperty('WebkitTextStroke'), 'WebkitTextStroke')
        assert.equal(canonicalProperty('-webkit-user-select'), 'userSelect')
        assert.equal(canonicalProperty('-webkit-line-clamp'), 'lineClamp')
        assert.equal(canonicalProperty('WebkitLineClamp'), 'lineClamp')
        assert.equal(
            canonicalProperty('-webkit-backdrop-filter'),
            'backdropFilter'
        )
        assert.equal(
            canonicalProperty('-webkit-font-smoothing'),
            'WebkitFontSmoothing'
        )
        assert.equal(
            canonicalProperty('-moz-osx-font-smoothing'),
            'MozOsxFontSmoothing'
        )
        assert.equal(canonicalProperty('-webkit-box-orient'), 'WebkitBoxOrient')
        assert.equal(canonicalProperty('fontWidth'), 'fontStretch')
        assert.equal(canonicalProperty('font-width'), 'fontStretch')
        assert.equal(cssInJsName('-ms-overflow-style'), 'msOverflowStyle')
        assert.equal(canonicalProperty('--tw-shadow'), '--tw-shadow')
    })
    test('logical axes and border sides resolve per writing mode', () => {
        assert.deepEqual(
            longhandFootprint('overflowInline', 'horizontal-tb ltr'),
            ['overflowX']
        )
        assert.deepEqual(
            longhandFootprint('overflowInline', 'vertical-rl ltr'),
            ['overflowY']
        )
        assert.deepEqual(
            longhandFootprint('overscrollBehaviorBlock', 'horizontal-tb rtl'),
            ['overscrollBehaviorY']
        )
        assert.deepEqual(
            longhandFootprint('borderInlineStart', 'horizontal-tb rtl'),
            ['borderRightWidth', 'borderRightStyle', 'borderRightColor']
        )
        assert.equal(
            longhandFootprint('borderBlock', 'horizontal-tb ltr').length,
            6
        )
    })
})

describe('assignment keys', () => {
    test('a key is its own merge key', () => {
        assert.equal(assignmentKey(key('padding'), ['pt-2']), 'padding')
    })
    test('a utilities value is one assignment keyed by its classes in UTF-8 order', () => {
        const utilities = { kind: 'utilities', reason: 'no-property' } as const
        assert.equal(
            assignmentKey(utilities, ['[--b:1px]', '[--a:1px]']),
            'utilities.[--a:1px] [--b:1px]'
        )
        assert.equal(
            assignmentKey(utilities, ['[--a:1px]']),
            'utilities.[--a:1px]'
        )
    })
})

describe('arbitrary properties', () => {
    test('a key lists the table property spellings that land in it', () => {
        const padding = keyArbitraryProperties('padding')
        for (const spelling of [
            'padding',
            'padding-top',
            'padding-inline-start',
            'padding-block',
        ])
            assert.ok(padding.includes(spelling), spelling)
        assert.ok(keyArbitraryProperties('border').includes('border-block-end'))
        assert.ok(
            keyArbitraryProperties('backgroundPosition').includes(
                'background-position-x'
            )
        )
        assert.deepEqual(keyArbitraryProperties('fontStretch'), [
            'font-stretch',
            'font-width',
        ])
        assert.deepEqual(keyArbitraryProperties('WebkitFontSmoothing'), [
            '-webkit-font-smoothing',
        ])
        assert.deepEqual(keyArbitraryProperties('WebkitTextStroke'), [
            '-webkit-text-stroke',
        ])
        assert.deepEqual(keyArbitraryProperties('backdropFilter'), [
            'backdrop-filter',
        ])
        assert.deepEqual(keyArbitraryProperties('utilities'), [])
        assert.deepEqual(keyArbitraryProperties('paddingTop'), [])
        assert.deepEqual(keyArbitraryProperties('shadow'), [])
    })
})
