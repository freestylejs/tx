import type { ThemeExposure } from '@tailwind-x/model'

/**
 * What a token's value must be (TX1261), read from the keys whose roots take its namespace (`ThemeNamespace.keys`),
 * never from a table of namespace names: a namespace read by `fontSize` holds text sizes, one read by a color key holds
 * colors. A namespace no key reads, or one whose keys say nothing narrower, holds any one static CSS value.
 */
export type ValueKind =
    | 'animation'
    | 'text'
    | 'font-family'
    | 'font-weight'
    | 'line-height'
    | 'length'
    | 'color'
    | 'shadow'
    | 'filter'
    | 'length-percentage'
    | 'ratio'
    | 'easing'
    | 'length-or-number'
    | 'number-or-percentage'
    | 'css-value'

const isColorKey = (key: string): boolean =>
    key === 'color' ||
    key === 'fill' ||
    key === 'stroke' ||
    key.endsWith('Color')

/** The kind of a namespace's values, first match wins (a color namespace that also colors shadows stays a color). */
export function valueKindOf(
    exposure: ThemeExposure,
    keys: readonly string[]
): ValueKind {
    if (exposure === 'resource') return 'animation'
    const has = (key: string) => keys.includes(key)
    if (has('fontSize')) return 'text'
    if (has('fontFamily')) return 'font-family'
    if (has('fontWeight')) return 'font-weight'
    if (has('lineHeight')) return 'line-height'
    if (has('letterSpacing')) return 'length'
    if (keys.some(isColorKey)) return 'color'
    if (has('boxShadow') || has('textShadow')) return 'shadow'
    if (has('filter') || has('backdropFilter')) return 'filter'
    if (keys.some((key) => key.endsWith('Radius'))) return 'length-percentage'
    if (has('aspectRatio')) return 'ratio'
    if (has('transitionTimingFunction')) return 'easing'
    if (has('tabSize')) return 'length-or-number'
    if (has('zoom')) return 'number-or-percentage'
    return 'css-value'
}

const LENGTH_UNITS =
    '(?:px|rem|em|ex|ch|cap|ic|lh|rlh|vw|vh|vi|vb|vmin|vmax|svw|svh|lvw|lvh|dvw|dvh|cm|mm|Q|in|pt|pc)'
const CSS_FUNCTION = '(?:var|calc|min|max|clamp|env)\\([^;{}]+\\)'
const LENGTH = new RegExp(
    `^(?:0|-?(?:\\d+|\\d*\\.\\d+)${LENGTH_UNITS}|${CSS_FUNCTION})$`,
    'u'
)
const LENGTH_OR_PERCENTAGE = new RegExp(
    `^(?:0|-?(?:\\d+|\\d*\\.\\d+)(?:${LENGTH_UNITS}|%)|${CSS_FUNCTION})$`,
    'u'
)
const PERCENTAGE =
    /^(?:-?(?:\d+|\d*\.\d+)%|(?:var|calc|min|max|clamp)\([^;{}]+\))$/u
const NUMBER = /^-?(?:\d+|\d*\.\d+)$/u
const RATIO =
    /^(?:\d+(?:\.\d+)?\s*\/\s*\d+(?:\.\d+)?|(?:var|calc)\([^;{}]+\))$/u
// Tailwind's own theme functions (`--alpha()`, `--theme()`) are colors too: Tailwind compiles them.
const COLOR =
    /^(?:#[0-9a-f]{3,8}|(?:rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch|color|color-mix|light-dark|--alpha|--theme)\([^;{}]+\)|(?:var|env)\([^;{}]+\)|[a-zA-Z][a-zA-Z0-9-]*)$/iu
const EASING =
    /^(?:linear|ease|ease-in|ease-out|ease-in-out|step-start|step-end|(?:cubic-bezier|steps|linear)\([^;{}]+\)|var\([^;{}]+\))$/u
const FONT_WEIGHT =
    /^(?:normal|bold|bolder|lighter|[1-9]\d{0,2}|1000|var\([^;{}]+\))$/u
const SAFE = /^[^;{}]+$/u

/** Why a static CSS text cannot be one value: empty, or it would end the declaration it is written into. */
export function unsafeText(value: string): string | null {
    const text = value.trim()
    if (text.length === 0) return 'it is empty'
    return SAFE.test(text)
        ? null
        : 'it contains a declaration delimiter (; { })'
}

/** Why a literal is not a value of `kind`, or `null` when it is one. */
export function literalProblem(
    kind: ValueKind,
    value: string | number
): string | null {
    if (typeof value === 'number') return numberProblem(kind, value)
    const unsafe = unsafeText(value)
    if (unsafe !== null) return unsafe
    const text = value.trim()
    const pattern = PATTERNS[kind]
    if (pattern === undefined || pattern.test(text)) return null
    if (kind === 'line-height' && (text === 'normal' || NUMBER.test(text)))
        return null
    return `${JSON.stringify(value)} is not a ${LABELS[kind]}`
}

const PATTERNS: Partial<Record<ValueKind, RegExp>> = {
    color: COLOR,
    length: LENGTH,
    'line-height': LENGTH,
    'length-percentage': LENGTH_OR_PERCENTAGE,
    ratio: RATIO,
    easing: EASING,
    'font-weight': FONT_WEIGHT,
    'length-or-number': LENGTH,
    'number-or-percentage': PERCENTAGE,
}

const LABELS: Readonly<Record<ValueKind, string>> = {
    animation: 'tx.css.animation() resource',
    text: 'text size',
    'font-family': 'font family',
    'font-weight': 'font weight (1 to 1000, normal, bold)',
    'line-height': 'line height',
    length: 'length',
    color: 'color',
    shadow: 'shadow',
    filter: 'filter value',
    'length-percentage': 'length or percentage',
    ratio: 'ratio (16 / 9)',
    easing: 'easing function',
    'length-or-number': 'length or number',
    'number-or-percentage': 'number or percentage',
    'css-value': 'CSS value',
}

function numberProblem(kind: ValueKind, value: number): string | null {
    if (!Number.isFinite(value)) return `${value} is not a finite number`
    switch (kind) {
        case 'font-weight':
            return Number.isInteger(value) && value >= 1 && value <= 1000
                ? null
                : `a font weight is an integer from 1 to 1000, not ${value}`
        case 'line-height':
        case 'length-or-number':
            return value >= 0 ? null : `${value} is negative`
        case 'number-or-percentage':
        case 'css-value':
            return null
        default:
            return `${value} is a bare number; write a ${LABELS[kind]} as text`
    }
}

/** Which structured helpers a kind accepts (`tx.css.shadow`, `tx.css.cubicBezier`, `{ family }`). */
export function acceptsStructured(
    kind: ValueKind,
    helper: 'shadow' | 'cubicBezier' | 'family'
): boolean {
    switch (helper) {
        case 'shadow':
            return (
                kind === 'shadow' || kind === 'filter' || kind === 'css-value'
            )
        case 'cubicBezier':
            return kind === 'easing' || kind === 'css-value'
        case 'family':
            return kind === 'font-family' || kind === 'css-value'
    }
}

/** The companions of a text size (`{ size, lineHeight, letterSpacing, fontWeight }`) and the CSS suffix of each. */
export const TEXT_COMPANIONS: readonly (readonly [
    field: string,
    suffix: string,
    kind: ValueKind,
])[] = [
    ['lineHeight', 'line-height', 'line-height'],
    ['letterSpacing', 'letter-spacing', 'length'],
    ['fontWeight', 'font-weight', 'font-weight'],
]

/** A `@keyframes` step selector: `from`, `to`, or percentages. */
export const KEYFRAME_SELECTOR =
    /^(?:from|to|(?:\d+(?:\.\d+)?)%(?:\s*,\s*(?:\d+(?:\.\d+)?)%)*)$/u

/** A keyframe declaration's property: a CSS property or a custom property. */
export const KEYFRAME_PROPERTY = /^(?:--[a-zA-Z0-9_-]+|[a-zA-Z][a-zA-Z0-9-]*)$/u
