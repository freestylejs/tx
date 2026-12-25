import { CSS_WRITE_SHORTHANDS, TX_SHORTHANDS } from './shorthands.ts'

/**
 * Writing modes and footprints (keys-and-merging §4.2): which physical
 * longhands a declared property covers in each writing mode. Cells compare
 * classes by these longhands, so a logical side and its physical twin meet.
 */

/** Writing modes a logical longhand is resolved in, by mode index. */
export const TX_KEY_WRITING_MODES = [
    'horizontal-tb ltr',
    'horizontal-tb rtl',
    'vertical-rl ltr',
    'vertical-rl rtl',
    'vertical-lr ltr',
    'vertical-lr rtl',
] as const

export type WritingMode = (typeof TX_KEY_WRITING_MODES)[number]
type PhysicalSide = 'Top' | 'Right' | 'Bottom' | 'Left'
type LogicalSide = 'InlineStart' | 'InlineEnd' | 'BlockStart' | 'BlockEnd'

const LOGICAL_SIDES: Readonly<
    Record<WritingMode, Readonly<Record<LogicalSide, PhysicalSide>>>
> = {
    'horizontal-tb ltr': {
        InlineStart: 'Left',
        InlineEnd: 'Right',
        BlockStart: 'Top',
        BlockEnd: 'Bottom',
    },
    'horizontal-tb rtl': {
        InlineStart: 'Right',
        InlineEnd: 'Left',
        BlockStart: 'Top',
        BlockEnd: 'Bottom',
    },
    'vertical-rl ltr': {
        InlineStart: 'Top',
        InlineEnd: 'Bottom',
        BlockStart: 'Right',
        BlockEnd: 'Left',
    },
    'vertical-rl rtl': {
        InlineStart: 'Bottom',
        InlineEnd: 'Top',
        BlockStart: 'Right',
        BlockEnd: 'Left',
    },
    'vertical-lr ltr': {
        InlineStart: 'Top',
        InlineEnd: 'Bottom',
        BlockStart: 'Left',
        BlockEnd: 'Right',
    },
    'vertical-lr rtl': {
        InlineStart: 'Bottom',
        InlineEnd: 'Top',
        BlockStart: 'Left',
        BlockEnd: 'Right',
    },
}

// ------------------------------------------------------------ direction groups

const SIDE_GROUPS: readonly {
    readonly stem: string
    readonly suffix: string
    readonly physical: (side: PhysicalSide) => string
}[] = [
    { stem: 'padding', suffix: '', physical: (side) => `padding${side}` },
    { stem: 'margin', suffix: '', physical: (side) => `margin${side}` },
    {
        stem: 'scrollMargin',
        suffix: '',
        physical: (side) => `scrollMargin${side}`,
    },
    {
        stem: 'scrollPadding',
        suffix: '',
        physical: (side) => `scrollPadding${side}`,
    },
    { stem: 'inset', suffix: '', physical: (side) => side.toLowerCase() },
    {
        stem: 'border',
        suffix: 'Width',
        physical: (side) => `border${side}Width`,
    },
    {
        stem: 'border',
        suffix: 'Style',
        physical: (side) => `border${side}Style`,
    },
    {
        stem: 'border',
        suffix: 'Color',
        physical: (side) => `border${side}Color`,
    },
]

const PHYSICAL_SIDES: readonly PhysicalSide[] = [
    'Top',
    'Right',
    'Bottom',
    'Left',
]

function sideFootprint(
    property: string,
    mode: WritingMode
): readonly string[] | null {
    for (const group of SIDE_GROUPS) {
        if (
            !property.startsWith(group.stem) ||
            !property.endsWith(group.suffix)
        )
            continue
        const side = property.slice(
            group.stem.length,
            property.length - group.suffix.length
        )
        const logical = LOGICAL_SIDES[mode]
        switch (side) {
            case '':
                return PHYSICAL_SIDES.map(group.physical)
            case 'Inline':
                return [
                    group.physical(logical.InlineStart),
                    group.physical(logical.InlineEnd),
                ]
            case 'Block':
                return [
                    group.physical(logical.BlockStart),
                    group.physical(logical.BlockEnd),
                ]
            case 'InlineStart':
            case 'InlineEnd':
            case 'BlockStart':
            case 'BlockEnd':
                return [group.physical(logical[side])]
            case 'Top':
            case 'Right':
            case 'Bottom':
            case 'Left':
                return [group.physical(side)]
        }
    }
    return null
}

/** Logical axes of the `…X`/`…Y` pairs: `overflowInline` is `overflowX` in a horizontal mode. */
const AXIS_STEMS = ['overflow', 'overscrollBehavior'] as const

function axisFootprint(
    property: string,
    mode: WritingMode
): readonly string[] | null {
    for (const stem of AXIS_STEMS) {
        const axis = property.slice(stem.length)
        if (
            !property.startsWith(stem) ||
            (axis !== 'Inline' && axis !== 'Block')
        )
            continue
        const horizontal = mode.startsWith('horizontal')
        return [`${stem}${(axis === 'Inline') === horizontal ? 'X' : 'Y'}`]
    }
    return null
}

const CORNER = /^border(Start|End)(Start|End)Radius$/u

function cornerFootprint(
    property: string,
    mode: WritingMode
): readonly string[] | null {
    const match = CORNER.exec(property)
    if (!match) return null
    const logical = LOGICAL_SIDES[mode]
    const sides = [
        logical[`Block${match[1] as 'Start' | 'End'}`],
        logical[`Inline${match[2] as 'Start' | 'End'}`],
    ]
    const vertical = sides.find((side) => side === 'Top' || side === 'Bottom')!
    const horizontal = sides.find(
        (side) => side === 'Left' || side === 'Right'
    )!
    return [`border${vertical}${horizontal}Radius`]
}

/** Inline/block dimensions resolve to physical axes, including their min/max forms. */
function sizeFootprint(
    property: string,
    mode: WritingMode
): readonly string[] | null {
    const match =
        /^(?:(min|max|containIntrinsic)(Inline|Block)Size|(inline|block)Size)$/u.exec(
            property
        )
    if (!match) return null
    const axis = (match[2] ?? match[3])?.toLowerCase()
    const width = (axis === 'inline') === mode.startsWith('horizontal')
    return [
        match[1]
            ? match[1] + (width ? 'Width' : 'Height')
            : width
              ? 'width'
              : 'height',
    ]
}

/** A memoized physical or taxonomy relation, sharing only direction resolution. */
class Footprints {
    readonly #cache = new Map<string, readonly string[]>()
    readonly #shorthands: Readonly<Record<string, readonly string[]>>
    readonly #physical: boolean

    constructor(
        shorthands: Readonly<Record<string, readonly string[]>>,
        physical: boolean
    ) {
        this.#shorthands = shorthands
        this.#physical = physical
    }

    of(property: string, mode: WritingMode): readonly string[] {
        const key = `${mode}\u0000${property}`
        let footprint = this.#cache.get(key)
        if (footprint === undefined) {
            footprint = Object.freeze(this.#expand(property, mode))
            this.#cache.set(key, footprint)
        }
        return footprint
    }

    #expand(property: string, mode: WritingMode): readonly string[] {
        if (property.startsWith('--')) return [property]
        const directional =
            sideFootprint(property, mode) ??
            cornerFootprint(property, mode) ??
            axisFootprint(property, mode) ??
            (this.#physical ? sizeFootprint(property, mode) : null)
        if (directional) return directional
        const longhands = this.#shorthands[property]
        if (!longhands) return [property]
        return [
            ...new Set(
                longhands.flatMap((longhand) => this.of(longhand, mode))
            ),
        ]
    }
}

const WRITES = new Footprints(CSS_WRITE_SHORTHANDS, true)
const TAXONOMY = new Footprints(TX_SHORTHANDS, false)

/**
 * The physical longhands a declared property (canonical camelCase) covers in
 * one writing mode. A custom property covers itself. Memoized; the answer is
 * frozen, because every caller shares it. `sideFootprint`, `cornerFootprint`
 * and `axisFootprint` run only from here, so they run once per property and
 * mode too.
 */
export function longhandFootprint(
    property: string,
    mode: WritingMode
): readonly string[] {
    return WRITES.of(property, mode)
}

/** Coverage for authoring key selection only, not CSS writes or contract admission. */
export function keyLonghandFootprint(
    property: string,
    mode: WritingMode
): readonly string[] {
    return TAXONOMY.of(property, mode)
}

// ------------------------------------------------------------------------ links
