import { TX_CSS_PROPERTIES } from './css_properties.ts'
import { canonicalProperty } from './properties.ts'

/**
 * CSS shorthand components and reset-only longhands. The authoring taxonomy
 * selects shorthand keys independently of the physical write relation.
 * Directional components resolve per writing mode in writing_modes.ts.
 */

const BORDER_SIDE_LONGHANDS = (side: string): readonly string[] => [
    `border${side}Width`,
    `border${side}Style`,
    `border${side}Color`,
]

/** Syntactic shorthand components, including intermediate shorthands. */
const COMPONENTS = {
    placeItems: ['alignItems', 'justifyItems'],
    placeContent: ['alignContent', 'justifyContent'],
    placeSelf: ['alignSelf', 'justifySelf'],
    flex: ['flexGrow', 'flexShrink', 'flexBasis'],
    flexFlow: ['flexDirection', 'flexWrap'],
    textWrap: ['textWrapMode', 'textWrapStyle'],
    whiteSpace: ['whiteSpaceCollapse', 'textWrapMode'],
    gap: ['rowGap', 'columnGap'],
    overflow: ['overflowX', 'overflowY'],
    backgroundPosition: ['backgroundPositionX', 'backgroundPositionY'],
    overscrollBehavior: ['overscrollBehaviorX', 'overscrollBehaviorY'],
    gridColumn: ['gridColumnStart', 'gridColumnEnd'],
    gridRow: ['gridRowStart', 'gridRowEnd'],
    gridArea: [
        'gridRowStart',
        'gridColumnStart',
        'gridRowEnd',
        'gridColumnEnd',
    ],
    gridTemplate: [
        'gridTemplateRows',
        'gridTemplateColumns',
        'gridTemplateAreas',
    ],
    grid: [
        'gridTemplateRows',
        'gridTemplateColumns',
        'gridTemplateAreas',
        'gridAutoRows',
        'gridAutoColumns',
        'gridAutoFlow',
    ],
    outline: ['outlineWidth', 'outlineStyle', 'outlineColor'],
    borderRadius: [
        'borderTopLeftRadius',
        'borderTopRightRadius',
        'borderBottomRightRadius',
        'borderBottomLeftRadius',
    ],
    border: [
        ...BORDER_SIDE_LONGHANDS('Top'),
        ...BORDER_SIDE_LONGHANDS('Right'),
        ...BORDER_SIDE_LONGHANDS('Bottom'),
        ...BORDER_SIDE_LONGHANDS('Left'),
    ],
    borderTop: BORDER_SIDE_LONGHANDS('Top'),
    borderRight: BORDER_SIDE_LONGHANDS('Right'),
    borderBottom: BORDER_SIDE_LONGHANDS('Bottom'),
    borderLeft: BORDER_SIDE_LONGHANDS('Left'),
    borderInline: BORDER_SIDE_LONGHANDS('Inline'),
    borderBlock: BORDER_SIDE_LONGHANDS('Block'),
    borderInlineStart: BORDER_SIDE_LONGHANDS('InlineStart'),
    borderInlineEnd: BORDER_SIDE_LONGHANDS('InlineEnd'),
    borderBlockStart: BORDER_SIDE_LONGHANDS('BlockStart'),
    borderBlockEnd: BORDER_SIDE_LONGHANDS('BlockEnd'),
    transition: [
        'transitionProperty',
        'transitionDuration',
        'transitionTimingFunction',
        'transitionDelay',
        'transitionBehavior',
    ],
    animation: [
        'animationName',
        'animationDuration',
        'animationTimingFunction',
        'animationDelay',
        'animationIterationCount',
        'animationDirection',
        'animationFillMode',
        'animationPlayState',
    ],
    mask: [
        'maskImage',
        'maskPosition',
        'maskSize',
        'maskRepeat',
        'maskOrigin',
        'maskClip',
        'maskComposite',
        'maskMode',
    ],
    background: [
        'backgroundImage',
        'backgroundPosition',
        'backgroundSize',
        'backgroundRepeat',
        'backgroundOrigin',
        'backgroundClip',
        'backgroundAttachment',
        'backgroundColor',
    ],
    font: [
        'fontStyle',
        'fontVariant',
        'fontWeight',
        'fontStretch',
        'fontSize',
        'lineHeight',
        'fontFamily',
    ],
    textDecoration: [
        'textDecorationLine',
        'textDecorationStyle',
        'textDecorationColor',
        'textDecorationThickness',
    ],
    listStyle: ['listStyleType', 'listStylePosition', 'listStyleImage'],
    columnRule: ['columnRuleWidth', 'columnRuleStyle', 'columnRuleColor'],
    columns: ['columnWidth', 'columnCount'],
    fontVariant: [
        'fontVariantAlternates',
        'fontVariantCaps',
        'fontVariantEastAsian',
        'fontVariantEmoji',
        'fontVariantLigatures',
        'fontVariantNumeric',
        'fontVariantPosition',
    ],
    borderImage: [
        'borderImageSource',
        'borderImageSlice',
        'borderImageWidth',
        'borderImageOutset',
        'borderImageRepeat',
    ],
    fontSynthesis: [
        'fontSynthesisWeight',
        'fontSynthesisStyle',
        'fontSynthesisSmallCaps',
        'fontSynthesisPosition',
    ],
    animationRange: ['animationRangeStart', 'animationRangeEnd'],
    container: ['containerName', 'containerType'],
    scrollTimeline: ['scrollTimelineName', 'scrollTimelineAxis'],
    viewTimeline: ['viewTimelineName', 'viewTimelineAxis', 'viewTimelineInset'],
    offset: [
        'offsetPosition',
        'offsetPath',
        'offsetDistance',
        'offsetRotate',
        'offsetAnchor',
    ],
    textEmphasis: ['textEmphasisStyle', 'textEmphasisColor'],
    textBox: ['textBoxTrim', 'textBoxEdge'],
    containIntrinsicSize: ['containIntrinsicWidth', 'containIntrinsicHeight'],
    maskBorder: [
        'maskBorderSource',
        'maskBorderSlice',
        'maskBorderWidth',
        'maskBorderOutset',
        'maskBorderRepeat',
        'maskBorderMode',
    ],
} satisfies Readonly<Record<string, readonly string[]>>

/** The shorthand keys eligible for authoring-key selection (§3.3). */
const AUTHORING_SHORTHANDS = [
    'placeItems',
    'placeContent',
    'placeSelf',
    'flex',
    'flexFlow',
    'textWrap',
    'whiteSpace',
    'gap',
    'overflow',
    'backgroundPosition',
    'overscrollBehavior',
    'gridColumn',
    'gridRow',
    'gridArea',
    'gridTemplate',
    'grid',
    'outline',
    'borderRadius',
    'border',
    'borderTop',
    'borderRight',
    'borderBottom',
    'borderLeft',
    'borderInline',
    'borderBlock',
    'borderInlineStart',
    'borderInlineEnd',
    'borderBlockStart',
    'borderBlockEnd',
    'transition',
    'animation',
    'mask',
    'background',
    'font',
    'textDecoration',
    'listStyle',
    'columnRule',
    'columns',
] as const satisfies readonly (keyof typeof COMPONENTS)[]

export const TX_SHORTHANDS: Readonly<Record<string, readonly string[]>> =
    Object.fromEntries(
        AUTHORING_SHORTHANDS.map((name) => [name, COMPONENTS[name]])
    )

/** Physical writes include reset-only properties even when absent from the value syntax. */
export const CSS_WRITE_SHORTHANDS: Readonly<Record<string, readonly string[]>> =
    {
        ...COMPONENTS,
        // The reset covers the entire property table, not the authoring
        // taxonomy. Its components expand through the same physical relation.
        all: [
            ...new Set(
                TX_CSS_PROPERTIES.filter(
                    (property) =>
                        property !== 'all' &&
                        property !== 'direction' &&
                        property !== 'unicode-bidi' &&
                        !property.startsWith('--')
                ).map(canonicalProperty)
            ),
        ],
        border: [...COMPONENTS.border, 'borderImage'],
        font: [
            ...COMPONENTS.font,
            'fontOpticalSizing',
            'fontSizeAdjust',
            'fontKerning',
            'fontFeatureSettings',
            'fontVariationSettings',
            'fontLanguageOverride',
        ],
        animation: [
            ...COMPONENTS.animation,
            'animationTimeline',
            'animationRange',
        ],
        mask: [...COMPONENTS.mask, 'maskBorder'],
    }
