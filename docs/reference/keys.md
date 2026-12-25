# Style keys

A style's keys are CSS properties, named as in CSS-in-JS (`backgroundColor`, `WebkitFontSmoothing`). A class goes under the key of the CSS property it sets, and direction stays in the class: `padding: "pt-2"`, `borderRadius: "rounded-tl-sm"`. Every other CSS property is its own key, even when a shorthand covers it: `alignItems: "items-center"`, `flexShrink: "shrink-0"`. A class that sets several properties goes under the one shorthand that covers them, otherwise under its lead property: `width: "size-4"`, `overflow: "truncate"`. `utilities` holds only the classes that set no CSS property, such as the `group` and `peer` markers.

Last write wins per key and variant path. A later class also removes an earlier one in another key that sets the same property, unless it only narrows it (see [Combine styles](../guides/tasks/composition.md)).

After `tx prepare`, your editor completes every key of your project and the classes each one takes, and hovering a key shows its CSS property, its classes by root, an example class with the CSS Tailwind writes for it, the other forms it takes, its related keys and its MDN page. A class under the wrong key fails with TX1203, which names the right key. A directional name used as a key fails with TX1209. For a directional CSS property it names the key that holds the direction (`paddingTop`: write its classes under `padding`); for a name that is no CSS property (`marginX`) it says to write each class under the CSS property it sets.

## Direction groups

These keys hold a property together with its sides, axes, corners or edges. The class carries the direction.

| Class | Key |
| --- | --- |
| `p-4`, `px-4`, `pt-2`, `ps-3` | `padding` |
| `m-2`, `-mt-2` | `margin` |
| `scroll-mt-4` | `scrollMargin` |
| `inset-0`, `inset-x-0`, `top-2` | `inset` |
| `gap-4`, `gap-x-2` | `gap` |
| `rounded-lg`, `rounded-tl-sm` | `borderRadius` |
| `border`, `border-2`, `border-x-2` | `borderWidth` |
| `border-dashed` | `borderStyle` |
| `border-red-500`, `border-t-gray-200` | `borderColor` |
| `overflow-hidden`, `overflow-x-auto` | `overflow` |
| `overscroll-none` | `overscrollBehavior` |
| `col-span-2` | `gridColumn` |
| `row-start-1` | `gridRow` |

## Keys that are easy to guess wrong

| Class | Key |
| --- | --- |
| `items-center` | `alignItems` |
| `justify-between` | `justifyContent` |
| `content-center` | `alignContent` |
| `justify-items-start` | `justifyItems` |
| `self-end` | `alignSelf` |
| `place-items-center` | `placeItems` |
| `flex-1` | `flex` |
| `grow` | `flexGrow` |
| `shrink-0` | `flexShrink` |
| `basis-1/2` | `flexBasis` |
| `flex-col` | `flexDirection` |
| `flex-wrap` | `flexWrap` |
| `flex`, `grid`, `hidden`, `inline-flex` | `display` |
| `whitespace-nowrap` | `whiteSpace` |
| `text-balance` | `textWrap` |
| `grid-cols-3` | `gridTemplateColumns` |
| `grid-flow-col` | `gridAutoFlow` |
| `outline`, `outline-2` | `outlineWidth` |
| `outline-solid`, `outline-hidden` | `outlineStyle` |
| `outline-blue-500` | `outlineColor` |
| `underline`, `line-through` | `textDecorationLine` |
| `decoration-2` | `textDecorationThickness` |
| `decoration-red-500` | `textDecorationColor` |
| `text-lg` | `fontSize` |
| `text-red-500` | `color` |
| `font-bold` | `fontWeight` |
| `leading-6` | `lineHeight` |
| `tracking-tight` | `letterSpacing` |
| `bg-white` | `backgroundColor` |
| `bg-linear-to-r`, `from-red-500`, `via-white`, `to-blue-500` | `backgroundImage` |
| `shadow-md`, `inset-shadow-sm`, `ring-2`, `ring-blue-300` | `boxShadow` |
| `blur-sm`, `brightness-75`, `drop-shadow-md` | `filter` |
| `backdrop-blur-sm` | `backdropFilter` |
| `rotate-45` | `rotate` |
| `rotate-x-45`, `skew-x-12` | `transform` |
| `scale-95` | `scale` |
| `translate-x-2` | `translate` |
| `transition`, `transition-colors` | `transitionProperty` |
| `duration-300` | `transitionDuration` |
| `ease-in-out` | `transitionTimingFunction` |
| `animate-spin` | `animation` |
| `stroke-2` | `strokeWidth` |

Layered utilities that compose one property go under that property and combine in one array: `boxShadow: ["shadow-sm", "ring-1", "ring-black/5"]`, `filter: ["blur-sm", "brightness-75"]`. A modifier stays in its class: `fontSize: "text-sm/6"`, `backgroundColor: "bg-red-500/50"`.

## Classes that set several properties

A class that sets several properties no one shorthand covers goes under its lead property: the property its value sets, otherwise the first property of its own CSS. It keeps its whole effect, and a later class of its key replaces it whole (`width: "w-8"` after `width: "size-4"` drops the height too).

| Class | Key |
| --- | --- |
| `size-4` | `width` |
| `container` | `width` |
| `truncate` | `overflow` |
| `sr-only`, `not-sr-only` | `position` |
| `line-clamp-2` | `lineClamp` |
| `antialiased`, `subpixel-antialiased` | `WebkitFontSmoothing` |

A class that styles another element goes under what it sets there, and that element is part of its path, like a variant:

| Class | Key |
| --- | --- |
| `space-x-4`, `space-y-2` | `margin` |
| `divide-y` | `borderWidth` |
| `divide-gray-200` | `borderColor` |
| `placeholder-gray-400` | `color` |

## Keys no class is under

Every CSS property is a key, also when no Tailwind class of your install is under it, so an arbitrary property always has a home: `transition: "[transition:opacity_150ms]"`, `animationDuration: "[animation-duration:2s]"`, `MozOsxFontSmoothing: "[-moz-osx-font-smoothing:auto]"`. The hover of such a key names the keys that hold Tailwind's classes for it: `transition` points to its longhands (`transitionProperty`, `transitionDuration`, …), `animationDuration` to its shorthand `animation`, and `MozOsxFontSmoothing` to `WebkitFontSmoothing`, whose `antialiased` also sets it.

## Where a key's values come from

A class built on a plain `@theme` variable goes under the key that namespace feeds. Define the variable in your CSS entry, then use the class. With `--color-brand: #3366ff`, write `color: "text-brand"`, `backgroundColor: "bg-brand"`, `borderColor: "border-brand"` or `backgroundImage: ["bg-linear-to-r", "from-brand"]`; with `--spacing-control: 0.75rem`, write `padding: "p-control"`, `flexBasis: "basis-control"` or `textIndent: "indent-control"`.

| `@theme` namespace | Keys it feeds |
| --- | --- |
| `--spacing-*` | `padding`, `margin`, `scrollMargin`, `scrollPadding`, `inset`, `gap`, `width`, `height`, `minWidth`, `minHeight`, `maxWidth`, `maxHeight`, `inlineSize` (4.2+), `blockSize` (4.2+), `minInlineSize` (4.2+), `minBlockSize` (4.2+), `maxInlineSize` (4.2+), `maxBlockSize` (4.2+), `flexBasis`, `borderSpacing`, `translate`, `textIndent`, `lineHeight` |
| `--color-*` | `color`, `backgroundColor`, `backgroundImage`, `borderColor`, `outlineColor`, `textDecorationColor`, `caretColor`, `accentColor`, `fill`, `stroke`, `boxShadow`, `textShadow` (4.1+), `filter` (4.1+), `mask` (4.1+), `scrollbarColor` (4.3+) |
| `--radius-*` | `borderRadius` |
| `--shadow-*` | `boxShadow` |
| `--inset-shadow-*` | `boxShadow` |
| `--text-*` | `fontSize` |
| `--font-*` | `fontFamily` |
| `--font-weight-*` | `fontWeight` |
| `--leading-*` | `lineHeight` |
| `--tracking-*` | `letterSpacing` |
| `--blur-*` | `filter`, `backdropFilter` |
| `--drop-shadow-*` | `filter` |
| `--perspective-*` | `perspective` |
| `--aspect-*` | `aspectRatio` |
| `--animate-*` | `animation` |
| `--ease-*` | `transitionTimingFunction` |
| `--container-*` | `maxWidth`, `width`, `minWidth`, `inlineSize` (4.2+), `minInlineSize` (4.2+), `maxInlineSize` (4.2+), `flexBasis`, `columns` |
| `--text-shadow-*` | `textShadow` (4.1+) |

`--breakpoint-*` feeds the variants (`$sm`, `$md`, …), not a key. A key marked (4.1+), (4.2+) or (4.3+) takes the namespace from that Tailwind minor on.

The class prefix comes from the utility, not only from the namespace. TX tokens (`tx.defineTokens`) map to the same keys; see [tokens and themes](../guides/tokens-and-themes.md).
