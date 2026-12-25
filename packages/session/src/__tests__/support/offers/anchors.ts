/**
 * Keys written by hand from Tailwind's documented CSS for each class: no code of TX or of the oracle decides them. They
 * catch a compiler and a type writer that agree on the same wrong key.
 */

/** Classes of the stock theme on every supported release. */
export const STOCK_ANCHORS: Readonly<Record<string, string>> = {
    rounded: 'borderRadius',
    'rounded-tl': 'borderRadius',
    'rounded-e-md': 'borderRadius',
    filter: 'filter',
    'filter-none': 'filter',
    blur: 'filter',
    'drop-shadow': 'filter',
    'backdrop-filter': 'backdropFilter',
    'backdrop-filter-none': 'backdropFilter',
    'backdrop-blur': 'backdropFilter',
    'inset-shadow-none': 'boxShadow',
    'shadow-sm': 'boxShadow',
    '-bg-conic': 'backgroundImage',
    'bg-linear-to-r': 'backgroundImage',
    'from-red-500': 'backgroundImage',
    'bg-red-500': 'backgroundColor',
    'flex-shrink': 'flexShrink',
    'flex-grow': 'flexGrow',
    'order-none': 'order',
    'max-w-screen-sm': 'maxWidth',
    'items-center': 'alignItems',
    'justify-between': 'justifyContent',
    'place-items-center': 'placeItems',
    'p-px': 'padding',
    '-mx-px': 'margin',
    'gap-x-px': 'gap',
    'top-full': 'inset',
    'overflow-x-auto': 'overflow',
    truncate: 'overflow',
    'sr-only': 'position',
    'size-full': 'width',
    container: 'width',
    antialiased: 'WebkitFontSmoothing',
    'break-normal': 'overflowWrap',
    'outline-hidden': 'outlineStyle',
    'space-x-px': 'margin',
    'divide-dashed': 'borderStyle',
    'text-lg': 'fontSize',
    'text-center': 'textAlign',
    'text-red-500': 'color',
    'line-clamp-none': 'lineClamp',
    'transform-gpu': 'transform',
    'animate-spin': 'animation',
}

/** The anchors a prefixed entry spells. */
export const withPrefix = (
    anchors: Readonly<Record<string, string>>,
    prefix: string
): Record<string, string> =>
    Object.fromEntries(
        Object.entries(anchors).map(([name, key]) => [prefix + name, key])
    )

/** `anchors` without some. */
export const without = (
    anchors: Readonly<Record<string, string>>,
    names: readonly string[]
): Record<string, string> =>
    Object.fromEntries(
        Object.entries(anchors).filter(([name]) => !names.includes(name))
    )

/** The stock anchors in an entry whose only color is `ink`. */
export const PALETTE_ANCHORS: Readonly<Record<string, string>> = {
    ...without(STOCK_ANCHORS, ['bg-red-500', 'text-red-500', 'from-red-500']),
    'bg-ink': 'backgroundColor',
    'text-ink': 'color',
    'from-ink': 'backgroundImage',
}
