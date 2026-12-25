# Keys and merging

Which key a Tailwind class is written under, and how styles merge. This is the complete rule; the
[keys reference](keys.md) is the short lookup and the [styling guide](../guides/styling.md) the introduction. How TX
computes these facts from the installed Tailwind is in the [architecture](../contributing/architecture.md) (§4).

What the rules hold to:

- Every key is a CSS property name as written in CSS-in-JS, so a Tailwind, CSS-in-JS or CSS author can guess it.
  `utilities` is the one field that is not, and it holds only classes that set no CSS property.
- Merging is key:value **last write wins**, class by class, with no exception cases.
- A Tailwind class keeps exactly its Tailwind effect. TX never substitutes, lowers, expands or reinterprets a class.
- There are no directional keys. Direction stays in the class, as Tailwind spells it (`padding: "pt-2"`).
- Keys come from one general rule over the installed Tailwind's own CSS, never from a list of classes.

Section numbers are stable: comments in the code cite them (`keys-and-merging §4.3`).

## 1. The two rules

**Key rule. A class goes under the CSS property it sets, named as in CSS-in-JS. Direction stays in the class.**

- *Direction* is a side, axis, corner or edge: `pt-2`, `px-4`, `gap-x-2`, `overflow-x-auto`, `rounded-tl-lg`, `border-t-2`,
  `col-start-2`, and inset's `top-0`/`start-0`. These classes go under the whole property: `padding`, `gap`, `overflow`,
  `borderRadius`, `borderWidth`, `gridColumn`, `inset` (§3.2).
- Every other CSS property is its own key, even when a shorthand covers it: `alignItems: "items-center"`,
  `justifyContent: "justify-between"`, `flexShrink: "shrink-0"`, `textWrap: "text-balance"`. A shorthand class goes under
  the shorthand: `placeItems: "place-items-center"`, `flex: "flex-1"`.
- A Tailwind helper variable counts as the CSS property that reads it, so layered utilities go under the property they
  compose and combine in one array: `boxShadow: ["shadow-sm", "ring-1", "ring-black/5"]`,
  `filter: ["blur-sm", "brightness-75"]`, `backgroundImage: ["bg-linear-to-r", "from-red-500", "to-blue-500"]`,
  `transform: ["rotate-x-45", "skew-x-12"]`.
- A class that sets several properties no one shorthand covers goes under its **lead property**: the property its value
  sets (`lineClamp: "line-clamp-3"`), otherwise the first property in its own CSS (`width: "size-4"`,
  `overflow: "truncate"`, `position: "sr-only"`, `width: "container"`, your own `@utility` recipes).
- A class that styles another element goes under what it sets there, and that element is part of its path, like a
  variant: `margin: "space-x-4"`, `borderWidth: "divide-y"`, `color: "placeholder-gray-400"`. So `margin: "space-x-4"` never
  replaces the element's own `margin`.
- Every CSS property is a key, also when no Tailwind utility sets it, so an arbitrary property always has a home:
  `boxShadow: "[box-shadow:0_0_0_1px_red]"`, `scrollbarGutter: "[scrollbar-gutter:stable]"`, `border: "[border:1px_solid_red]"`,
  `WebkitTextStroke: "[-webkit-text-stroke:1px]"`.
- A modifier stays in its class: `fontSize: "text-sm/6"`, `backgroundColor: "bg-red-500/50"`.
- "Sets" means the class's own declarations. Defaults that Tailwind pairs through a variable do not count (§3.4), and a
  vendor-prefixed property counts as its standard name when there is one (`-webkit-backdrop-filter` is `backdropFilter`).
- `utilities` holds what sets no CSS property of the key set (§3.5): the `group`/`peer` markers, custom properties
  nothing reads (`[--card-gap:12px]`), arbitrary properties MDN does not list as standard
  (`[-webkit-tap-highlight-color:transparent]`), and project utilities marked `verbatim-only`.

**Merge rule. Last write wins, class by class.**

1. **Same key.** A later write replaces the key whole, at the same path (variants, and a target other than the element).
   `padding: "pt-2"` replaces `padding: "p-4"`, because direction is part of the value; `width: "w-8"` replaces
   `width: "size-4"`, height included, because `size-4` is one value of `width`. `utilities` is not one key: each of its
   classes is its own key, so a later `utilities` write replaces only the same class.
2. **Shared write.** A later class also removes any earlier class, in any key, that writes one of the same things: a CSS
   property (compared by longhand), or a Tailwind helper variable (§4.2).
3. **Narrowing.** The earlier class stays when the later class only narrows it: the later class sets no CSS property the
   earlier one does not (helper variables aside, §4.2), and the installed Tailwind's stylesheet lets it win (§4.3). Both are
   kept and the later class wins what it sets: `placeItems` followed by `alignItems` keeps `justify-items`;
   `width: "size-4"` followed by `height: "h-2"` keeps the width.
4. **A class is never split.** If the later class also sets something else, or cannot beat the earlier one (an earlier `!`
   class against a later normal one, or a class from another stylesheet), the earlier class is removed whole. An earlier
   class whose every property has been narrowed by later classes has no effect left and is removed.

Order: inside one style object, fields apply in the order they are written, and a spread applies where it is written
(§4.6). Across styles, `tx.props`, `tx.className` and `tx.compose` apply their arguments in order. The classes of one array
value are one write and never remove each other (§4.7). Different paths never interact. Removal never depends on
the stylesheet; only narrowing does, and only when certified.

## 2. What people write

```ts
// CSS: display:flex; align-items:center; justify-content:space-between; gap:1rem; padding:1rem
tx.style({
  display: "flex",
  alignItems: "items-center",
  justifyContent: "justify-between",
  gap: "gap-4",
  padding: "p-4",
})
```

| Class | Key | Why |
|---|---|---|
| `items-center`, `justify-items-start` | `alignItems`, `justifyItems` | own CSS property |
| `justify-between`, `content-center` | `justifyContent`, `alignContent` | own CSS property |
| `self-end`, `justify-self-center` | `alignSelf`, `justifySelf` | own CSS property |
| `place-items-center`, `place-content-center`, `place-self-end` | `placeItems`, `placeContent`, `placeSelf` | the shorthand keeps its own classes |
| `grow`, `shrink-0`, `basis-1/2`, `flex-1` | `flexGrow`, `flexShrink`, `flexBasis`, `flex` | own CSS property / shorthand |
| `text-balance`, `text-nowrap` | `textWrap` | own CSS property |
| `whitespace-nowrap` | `whiteSpace` | own CSS property |
| `pt-2`, `top-0`, `gap-x-2`, `rounded-tl-lg`, `overflow-x-auto` | `padding`, `inset`, `gap`, `borderRadius`, `overflow` | direction stays in the class |
| `text-sm/6`, `text-lg` | `fontSize` | the modifier stays in the class; the default line height is paired |
| `shadow-sm`, `inset-shadow-xs`, `ring-1`, `ring-black/5`, `ring-offset-2` | `boxShadow` | their variables are read by `box-shadow` |
| `blur-sm`, `brightness-75`, `drop-shadow-md` / `backdrop-blur-sm` | `filter` / `backdropFilter` | same |
| `bg-linear-to-r`, `from-red-500`, `via-white`, `to-blue-500` | `backgroundImage` | same |
| `rotate-x-45`, `skew-x-12`, `transform-gpu` | `transform` | same |
| `line-clamp-3`, `line-clamp-none` | `lineClamp` | lead: its value sets `-webkit-line-clamp` |
| `size-4`, `size-full` | `width` | lead: its value sets width and height; width comes first |
| `truncate` | `overflow` | lead: first of `overflow`, `text-overflow`, `white-space` |
| `sr-only`, `not-sr-only` | `position` | lead: first property |
| `container` | `width` | lead: first property |
| `outline-hidden` | `outlineStyle` | lead: first property |
| `break-normal` | `overflowWrap` | lead: first property |
| `antialiased`, `subpixel-antialiased` | `WebkitFontSmoothing` | lead: first property; no standard name exists |
| `@utility card { padding: 1rem; border-radius: 0.5rem }` | `padding` | lead: first property |
| `space-x-4`, `space-x-reverse` | `margin` | what they set on the children |
| `divide-y`, `divide-gray-200`, `divide-dashed` | `borderWidth`, `borderColor`, `borderStyle` | same |
| `placeholder-gray-400` | `color` | what it sets on `::placeholder` |
| `group`, `peer/menu`, `[--card-gap:12px]` | `utilities` | no CSS property |
| `[box-shadow:0_0_0_1px_red]`, `[scrollbar-gutter:stable]`, `[border-top:1px_solid]` | `boxShadow`, `scrollbarGutter`, `border` | an arbitrary property goes under its CSS property; direction stays in the class |

## 3. Keys

### 3.1 Derivation

`Knowledge` in `@tailwind-x/model` classifies every class from the installed Tailwind's own CSS for it
(architecture §4.2), and `authoringKey` then decides its key, in this order (§3.6 says which stylesheet each step reads):

1. **Marker.** `group`, `peer` (optionally named) → `utilities`, as a marker.
2. **Modifier.** The key of `root-value/modifier` is the key of `root-value` when that class is valid and emits CSS
   (`text-sm/6` → `text-sm` → `fontSize`). Its cells (§4.2) are its own, modifier included.
3. **Target.** The class's *target* is the element when the class sets a property there (step 4), otherwise the first
   other selector of its CSS (the children of `space-x-4` and `divide-y`, the `::placeholder` of `placeholder-gray-400`).
   Each selector-list alternative supplies its own subject, including alternatives inside matching pseudo-classes. The
   next steps read the declarations at the target only. A target other than the element is part of the class's path
   (§4.2), exactly as a variant is.
4. **Properties.** The class's *properties* are the names of its declarations at the target, at-rules included, in the
   order of the class's own CSS, each counted once at its first position:
   - a certified default (§3.4) is left out;
   - a vendor-prefixed property takes its standard name when the property table of §3.5 has it, otherwise keeps its prefix
     (§3.3);
   - a directional property is its direction group (§3.2);
   - a helper variable counts as its readers (§3.3), at its position;
   - a custom property nothing reads, and a property outside the key set (§3.5), count as nothing.
   When `CandidateClassification.css` is non-null, the public classifier preserves declarations excluded by the
   certified-default and unread-custom-property rules in `CandidateClassification.omitted` ([session reference](session.md#f-candidate-and-catalogue-queries) F).
5. **None** → `utilities` (`[--card-gap:12px]`).
6. **One** → that key.
7. **One shorthand.** Several properties that one shorthand of the shorthand table covers, each a longhand of it or
   the shorthand itself → that shorthand (`mask-t-from-50%` sets `mask-image` and `mask-composite` → `mask`). When several
   shorthands cover them, the one with the fewest longhands.
8. **Lead property.** Otherwise the key is the class's lead property:
   - The *value properties* of a utility root are what its value controls: the properties that two or more of its catalog
     classes with a value set, and that every two of those declare differently. `size`: `width` and `height`. `outline`:
     `outlineWidth` and `outlineColor`. `line-clamp`: only `lineClamp`, because `line-clamp-3` and `line-clamp-4` declare
     `overflow` and `display` alike; this holds on Tailwind 4.1+ too, where `line-clamp-none` is a value of `line-clamp`
     and declares all of them differently.
   - A class with a value uses its own root. A class without one uses the longest functional root its name extends,
     equal to it or followed by `-` (`size-full` → `size`, `line-clamp-none` → `line-clamp`, `outline-hidden` → `outline`),
     and has none when no root qualifies (`truncate`, `sr-only`).
   - The lead property is the first of the class's properties that is a value property of its root (`line-clamp-3` and
     `line-clamp-none` → `lineClamp`; `size-4` and `size-full` → `width`). When none is, it is the first of the class's
     properties (`truncate` → `overflow`, `sr-only` → `position`, `outline-hidden` → `outlineStyle`,
     `antialiased` → `WebkitFontSmoothing`).

Every class has exactly one key, and it is in the key set (§3.5). The rule reads only the class's own CSS and the install's
catalog, so project and plugin utilities follow it exactly as core ones do, and the generated types list every class of the
install's catalog under its key (§8): every name Tailwind's own list, registry, theme and utilities propose whose compile
emits CSS (architecture §4.1).

### 3.2 Direction groups

A direction group is one key for a property and its sides, axes, corners or edges. The class carries the direction.

| Key | Directional properties |
|---|---|
| `padding`, `margin`, `scrollMargin`, `scrollPadding` | `…Top/Right/Bottom/Left`, `…Inline`, `…Block`, `…InlineStart/End`, `…BlockStart/End` |
| `inset` | `top`, `right`, `bottom`, `left`, `insetInline`, `insetBlock`, `insetInlineStart/End`, `insetBlockStart/End` |
| `gap` | `rowGap`, `columnGap` |
| `borderRadius` | the four physical and four logical corners |
| `borderWidth`, `borderStyle`, `borderColor` | the four physical and six logical sides |
| `border` | the side shorthands: `borderTop/Right/Bottom/Left`, `borderInline`, `borderBlock`, `borderInlineStart/End`, `borderBlockStart/End` |
| `overflow`, `overscrollBehavior` | `…X`, `…Y`, `…Inline`, `…Block` |
| `backgroundPosition` | `…X`, `…Y` |
| `gridColumn`, `gridRow` | `…Start`, `…End` |

Inside a direction group, `tx.member(property, value)` aims a token or variable at one direction (§5).

### 3.3 Helper variables, vendor names and shorthands

**Helper variables.** A helper variable is a custom property that some catalog class writes (`--tw-shadow`,
`--tw-ring-color`, `--tw-leading`, `--tw-gradient-from`). Its *readers* are the properties whose declarations read it, in
any catalog class at the same target, directly or through another helper variable: `--tw-ring-color` is read by
`--tw-ring-shadow`, which `box-shadow` reads, so its reader is `boxShadow`. Readers come from the installed
Tailwind's own CSS: for a variable Tailwind's own stylesheet knows, from that stylesheet; for any other, from the
project's utilities (§3.6). So `[--card-gap:12px]` goes under `gap` in a project whose `card` utility declares
`gap: var(--card-gap)`. On both supported edges this gives:

| Classes | Helper variables written | Key |
|---|---|---|
| `shadow-*`, `inset-shadow-*`, `ring-*`, `inset-ring-*`, `ring-offset-*`, `ring-inset` | `--tw-shadow`, `--tw-shadow-color`, `--tw-inset-shadow`, `--tw-ring-shadow`, `--tw-ring-color`, `--tw-ring-offset-width`, … | `boxShadow` |
| `blur-*`, `brightness-*`, `contrast-*`, `grayscale`, `hue-rotate-*`, `invert`, `saturate-*`, `sepia`, `drop-shadow-*` | `--tw-blur`, …, `--tw-drop-shadow`, `--tw-drop-shadow-color` | `filter` |
| `backdrop-blur-*` and the other `backdrop-*` filters | `--tw-backdrop-blur`, … | `backdropFilter` |
| `bg-linear-*`, `bg-radial`, `bg-conic`, `from-*`, `via-*`, `to-*` | `--tw-gradient-position`, `--tw-gradient-from`, …, `--tw-gradient-stops` | `backgroundImage` |
| `text-shadow-*` colors (Tailwind 4.1+) | `--tw-text-shadow-color` | `textShadow` |
| `rotate-x-*`, `skew-*`, `transform-gpu` | `--tw-rotate-x`, `--tw-skew-x`, … | `transform` |
| `space-x-reverse`, `divide-x-reverse` | `--tw-space-x-reverse`, `--tw-divide-x-reverse` (at the children) | `margin`, `borderWidth` |
| `mask-radial-at-bottom` | `--tw-mask-radial-position` | `maskImage` |

A helper variable nothing reads counts as nothing: `font-bold` writes `--tw-font-weight` and `font-weight` and is
`fontWeight`. A class that sets the composed property itself has the same key and replaces the layered classes like any
same-key write: `boxShadow: "[box-shadow:0_0_0_1px_red]"`, `filter: "filter-none"`, `backgroundImage: "bg-none"`. Layered
classes combine in one array, as any key's classes can (§4.7): `boxShadow: ["shadow-sm", "ring-1", "ring-black/5"]`,
`scrollSnapType: ["snap-x", "snap-mandatory"]`, `fontVariantNumeric: ["ordinal", "tabular-nums"]`. To change one layer,
restate the array: `box-shadow` is one CSS value, and the key holds it whole.

**Vendor names.** A vendor-prefixed property takes its standard name when the property table of §3.5 has one
(`-webkit-backdrop-filter` → `backdropFilter`, `-webkit-line-clamp` → `lineClamp`). Otherwise it keeps its prefix, in
CSS-in-JS spelling: `-webkit-font-smoothing` → `WebkitFontSmoothing`, `-moz-osx-font-smoothing` → `MozOsxFontSmoothing`,
`-webkit-text-stroke` → `WebkitTextStroke`. `font-width` is `fontStretch`, the name Tailwind and browsers use (§3.5).

**Shorthands** (the authoring taxonomy used by step 7; physical writes and contract admission use the footprint relation in §4.2): `placeItems`, `placeContent`, `placeSelf`, `flex`,
`textWrap` (mode + style), `whiteSpace` (collapse + text-wrap mode), `transition`, `mask`, `outline`, `border` and its sides,
`font`, `background`, `textDecoration`, `listStyle`, `grid`, `gridArea`, `gridTemplate`, `flexFlow`, `columnRule`, plus the
direction groups of §3.2.

### 3.4 Certified defaults

Tailwind pairs some utilities through a variable: `text-lg` declares `line-height: var(--tw-leading, var(--text-lg--line-height))`,
and every `leading-*` writes `--tw-leading` together with `line-height` set to the same value. A class's declaration
`P: var(--v[, fallback])` at target `T` (the element, or one selector of a foreign target, at-rules aside) is a *certified
default* when, from the writers of `--v` (Tailwind's own stylesheet's for a variable it knows, the project's otherwise, §3.6):

- it is outside any at-rule;
- the class also writes, at `T`, a CSS property whose name (§3.1 step 4) differs from `P`'s (a default never removes a
  class's only declaration);
- the class does not write `--v`, and at least one catalog utility writes `--v` at `T`;
- every catalog utility that writes `--v` at `T` does, there, one of: declares `P` (or a shorthand covering `P`) with the
  value it writes to `--v`; declares no property of `P`'s name; or resets `--v` to `initial`.

Writers are compared at the same target: the element's declarations against writers on the element, a foreign target's
against writers at the same selector. A certified default is not a write: it is excluded from the class's key decision and
from its cells. When `CandidateClassification.css` is non-null, the public classifier reports each such declaration in
`CandidateClassification.omitted` with reason `certified-default`. On both edges the certified defaults are the `text-<size>` line heights, the
`transition*` durations and easings, the border and outline styles behind every width utility, and the border styles
`divide-x` and `divide-y` set on
the children (`divide-dashed` writes `--tw-border-style` and `border-style` there). A later `fontSize: "text-lg"` does not
reset an explicit `lineHeight: "leading-7"`, and `borderWidth: "divide-y"` and `borderStyle: "divide-dashed"` keep each
other in either order, as in raw Tailwind.

### 3.5 The key set

The key set is fixed by `@tailwind-x/model`, the same on every install:

- the name (§3.1 step 4) of every property of the property table `TX_CSS_PROPERTIES`, in CSS-in-JS spelling. The
  table is MDN's standard and experimental CSS properties, pinned by the `mdn-data` release the table names: every unprefixed
  property, and every prefixed one whose unprefixed name the table lacks (`-webkit-text-stroke`). It also holds the listed
  additions, which are exactly the obsolete or vendor-only properties a core Tailwind class declares on a supported edge and
  the release does not list: `font-stretch` (MDN replaces it with `font-width`, its twin), `clip` (`sr-only` and
  `not-sr-only` on Tailwind 4.0), `-webkit-font-smoothing` and `-moz-osx-font-smoothing` (`antialiased`), and
  `-webkit-box-orient` (`line-clamp-*`). A directional property is folded into its direction group (§3.2), so it is never
  a key itself;
- `utilities`.

A name outside the key set is TX1209: `paddingTop` and `borderTop` (directions; write `padding`, `border`), `marginX`,
`shadow` and `size` (no CSS property). A key that no catalog class of the install lands in accepts arbitrary properties only
(`scrollbarGutter: "[scrollbar-gutter:stable]"`, `border: "[border:1px_solid_red]"`).

### 3.6 Tailwind's own stylesheet and the project

**A Tailwind class keeps the key Tailwind's own stylesheet gives it, in every project. Plugins and `@utility` never move
it. A variable or default Tailwind's own utilities don't know is placed by your project's utilities. Merging (cells,
narrowing flags) is still decided by your whole project's stylesheet.**

- *Tailwind's own stylesheet* is `@import "tailwindcss"` exactly as the installed package ships it, with no project
  input (Level 1, architecture §4.3). A class it has keeps the key §3.1 gives it there, whatever plugins, `@plugin`,
  `@config` or `@utility` add: with tw-animate-css, `duration-300` stays `transitionDuration` and `ease-in-out` stays
  `transitionTimingFunction`, although `animate-in` reads `--tw-duration` and `--tw-ease`.
- A class the project adds (a plugin or `@utility` class, a class a project theme key creates, an arbitrary value) gets
  its key from §3.1 over its own CSS. The readers (§3.3) and certified defaults (§3.4) of a variable Tailwind's own
  stylesheet knows come from that stylesheet; those of any other variable come from the project's utilities. The value
  properties (§3.1 step 8) of a root Tailwind's own stylesheet has are that stylesheet's.
- Cells (§4.2) come from each class's CSS in the project, and certification (§4.3) reads the project's whole stylesheet.
  A project utility that adds declarations to a core class changes what the class writes, never its key.

## 4. Merging

### 4.1 One function

`mergeAssignments` (`@tailwind-x/runtime`, `cells.ts`) implements §1's merge rule. The runtime, the compiler's static fold
and the package linker all call it, so they cannot disagree; no other copy of the rule exists. Its input
is a sequence of assignments in write order. An assignment is one key's value at one path: a key (path-qualified,
`mergeCellKey(path, key)`, where the path holds the class's variants and its target when that is not the element; `null` for
markers and `verbatim-only` utilities, which are only appended) and its classes (one, or a bundle). Each class carries its
candidate, its cells and its flags. The output is the surviving classes in order.

The algorithm takes three steps, which implement §1's four rules. For each later assignment `A` and each surviving
earlier class `e`:

1. `e`'s key equals `A`'s key → `e` is removed.
2. Otherwise, for each class `l` of `A` that overlaps `e` (shares a cell, §4.2): when `l` narrows `e` (§4.3), `e` stays and
   records the cells `l` covers; otherwise `e` is removed.
3. An `e` whose recorded cells cover all of its own cells is removed.

### 4.2 Cells

A class's cells are what it writes, computed at compile time by `@tailwind-x/model` from its CSS and the footprint tables:

- **Longhands.** Each CSS-property declaration covers its physical longhands (`padding` → four sides; `place-items` →
  `alignItems` + `justifyItems`; `white-space` → `whiteSpaceCollapse` + `textWrapMode`). A logical declaration covers a
  different physical side per writing mode, so it gets one cell per mode (`paddingLeft@0` … for the six modes of
  `TX_WRITING_MODES`); a physical declaration covers its longhand in every mode. Logical inline/block sizes and their
  min/max forms likewise resolve to physical width/height in each mode. The physical footprint is separate from the
  authoring shorthand taxonomy: it recursively expands intermediate shorthands and includes reset-only writes (for
  example, `font` resets the constituent `font-variant-*` properties and `border` resets `border-image-*`). The `all`
  reset covers every resettable property in the physical relation, except `direction`, `unicode-bidi` and custom
  properties. These same cells determine narrowing, bundle conflicts and admission.
- **Helper variables.** Each custom property the class writes is a cell (`--tw-shadow`).
- **Links.** A declaration whose value only reads Tailwind helper variables (`box-shadow: var(--tw-inset-shadow), …,
  var(--tw-shadow)`; `--tw-gradient-stops: var(…)`) is a *link*, and its cell is a link cell (`boxShadow~`,
  `--tw-gradient-stops~`). Links use the same physical footprint as direct declarations, including shorthand resets
  and mode-specific cells (`width@0~`). Two links of the same physical property in one mode do not overlap. A link overlaps a
  non-link declaration of the same physical property in a common mode, so `backgroundImage: "bg-linear-to-r"` and a later
  `background: "[background:red]"` do not both stay. A class that writes a property directly has no link cell for it in
  the modes where it writes it directly.
- **Targets.** Cells are path-qualified (`mergeCellKey`). A foreign target that a registered variant names shares that
  variant's path (`placeholder-gray-400` and `$placeholder: { color }`); any other foreign target is qualified by its
  selector (`space-x-4`, `divide-y`). A class's key is qualified the same way (§4.1), so `margin: "space-x-4"` (the
  children's margin) and `margin: "m-4"` (the element's) never replace each other, while `color: "placeholder-gray-400"` and
  `$placeholder: { color: "text-gray-500" }` are the same key. A mixed selector list writes cells on every subject,
  even when its key is at the element. The legacy pseudo-elements `:before`, `:after`, `:first-line` and
  `:first-letter` have the same subject as their double-colon spellings. The class is still replaced as a whole.
- **Conditions.** Declarations inside a class's at-rules count as the same cells whatever their condition: `container`'s
  responsive `max-width` is the cell `maxWidth`, and `outline-hidden`'s forced-colors `outline` covers the outline
  longhands. Certified defaults do not count.

Two classes **overlap** when they share a cell in a common writing mode, links of the same property aside. `l` is
**covered** by `e` when, in every writing mode, every CSS-property cell of `l` is a cell of `e`. Helper variables overlap
like any cell but are not compared for cover: writing one more helper variable does not make a class wider (`leading-8`
writes `--tw-leading` and still narrows `text-sm/6`).

### 4.3 Narrowing and certification

`l` narrows `e` when `l` is covered by `e`, `e` is not covered by `l`, both come from the same stylesheet (§4.5), and `l`
beats `e` in the cascade. Every overlapping declaration must be on the root subject of the utility, with root
specificity and no nested condition. Because the proof travels with the class rather than a pair, certification requires
all its retained writes to meet that condition. Under this proof:

- every declaration of `l` is important and every declaration of `e` is normal; or
- both classes have the same uniform importance, `l` is certified NARROWER and `e` is certified NARROWABLE.

Importance is the priority of the installed Tailwind's emitted declarations, including global importance, a candidate's
explicit mark, and literal `!important` declarations in custom utilities. Mixed priority or a write outside the proved
scope is uncertified and falls back to whole-class replacement, even when the other class is uniformly important.

Certification is decided per class and per stylesheet (the project's, §3.6), never from the rest of the application, so a
module's output never depends on other modules. It reads the installed Tailwind's own utility order (`getClassOrder`: the
order classes take in the stylesheet), which places any class, catalog or not, among the catalog classes. It compares cells as
cover does (CSS-property cells, §4.2) and only against catalog classes of a **different key**: same-key pairs are decided by
§1 rule 1 and never narrow (`width: "size-4"` and `width: "w-8"` replace each other).

Only classes that satisfy the root-declaration proof participate in the rank comparison:

- NARROWER(`c`): `c` sorts after every eligible catalog class of another key whose cells strictly contain `c`'s;
- NARROWABLE(`c`): `c` sorts before every eligible catalog class of another key whose cells `c`'s strictly contain.

The order is Tailwind's and total: where two classes tie on the property sort, Tailwind orders them by name, and
certification reads the order as it is. A class that writes no CSS property or fails the root-declaration proof gets
neither rank flag. An unproved narrowing falls back to §1 rule 4 (whole removal) and reports TX1213 (warning). On Tailwind 4.0.0 the utility sort compares the
first property index, then puts more properties first; on 4.1+ it compares the property-index list lexicographically, then
puts more declarations first; on all edges the property order lists shorthands before their longhands. So a strict
superset sorts before its subset, and the flags hold for the core catalog: `text-sm/6` is NARROWABLE (the `text-*` sizes
share its key; every `leading-*` sorts after it) and `leading-8` is NARROWER. Certification keeps that a checked fact for
every install, including project and plugin utilities.

### 4.4 Examples

| Earlier → later (same path) | Result | Rule |
|---|---|---|
| `padding: "p-4"` → `padding: "pt-2"` | `pt-2` | same key; write `["p-4", "pt-2"]` to keep both |
| `placeItems: "place-items-center"` → `alignItems: "items-start"` | `place-items-center items-start` | narrowed |
| `alignItems: "items-start"` → `placeItems: "place-items-center"` | `place-items-center` | removed |
| `width: "size-4"` → `height: "h-2"` | `size-4 h-2` (16 × 2px) | narrowed |
| `width: "size-4"` → `width: "w-8"` | `w-8` | same key: `size-4` is one value of `width`; write `["size-4", "w-8"]` to keep both |
| `width: "size-4"` → `height: "h-2"` → `width: "w-8"` | `h-2 w-8` | narrowed, then same key |
| `height: "h-2"` → `width: "size-4"` | `size-4` | removed |
| `width: "container"` → `maxWidth: "max-w-sm"` | `max-w-sm` | responsive writes lack the root-declaration proof |
| `lineClamp: "line-clamp-3"` → `display: "flex"` | `line-clamp-3 flex` | narrowed |
| `overflow: "truncate"` → `whiteSpace: "whitespace-pre"` | `truncate whitespace-pre` | narrowed |
| `overflow: "truncate"` → `overflow: "overflow-x-auto"` | `overflow-x-auto` | same key |
| `overflow: "truncate"` → `textWrap: "text-balance"` | `text-balance` | removed: `text-balance` also sets `text-wrap-style` |
| `whiteSpace: "whitespace-pre"` → `textWrap: "text-balance"` | `text-balance` | removed |
| `fontSize: "text-sm/6"` → `lineHeight: "leading-8"` | `text-sm/6 leading-8` | narrowed |
| `fontSize: "text-sm/6"` → `fontSize: "text-lg"` | `text-lg` (18px, text-lg's own line height) | same key |
| `position: "sr-only"` → `padding: "p-4"` | `sr-only p-4` | narrowed |
| `position: "sr-only!"` → `padding: "p-4"` | `p-4` | removed: a normal class cannot beat `!` |
| `position: "sr-only"` → `position: "static"` | `static` | same key |
| `borderWidth: "divide-y"` → `borderStyle: "divide-dashed"` | `divide-y divide-dashed` | no shared write: the style `divide-y` pairs is a default (§3.4) |
| `borderStyle: "divide-dashed"` → `borderWidth: "divide-y"` | `divide-dashed divide-y` | no shared write |
| `margin: "space-x-4"` → `margin: "m-2"` | `space-x-4 m-2` | different paths: the children's margin is not the element's |
| `margin: "space-x-4"` → `margin: "space-y-2"` | `space-y-2` | same key at the same target; write `["space-x-4", "space-y-2"]` to keep both |
| `color: "placeholder-gray-400"` → `$placeholder: { color: "text-gray-500" }` | `placeholder:text-gray-500` | same key at the same path |
| `boxShadow: ["shadow-sm", "ring-1", "ring-black/5"]` | `shadow-sm ring-1 ring-black/5` | one write: links never overlap |
| `boxShadow: ["shadow-sm", "ring-1", "ring-black/5"]` → `boxShadow: ["shadow-sm", "ring-1", "ring-blue-500"]` | `shadow-sm ring-1 ring-blue-500` | same key: restate the array to change one layer |
| `boxShadow: "shadow-lg"` → `boxShadow: "[box-shadow:0_0_0_1px_red]"` | `[box-shadow:0_0_0_1px_red]` | same key |
| `backgroundImage: ["bg-linear-to-r", "from-red-500", "via-white", "to-blue-500"]` | all four | one write: links never overlap |
| `backgroundImage: "bg-linear-to-r"` → `background: "[background:red]"` | `[background:red]` | removed: the link meets a direct write of `background-image` |
| `utilities: "[--card-gap:12px]"` → `utilities: "[--card-gap:16px]"` | `[--card-gap:16px]` | shared write of `--card-gap` |

### 4.5 Stylesheets

Narrowing is certified inside one sorted stylesheet. A precompiled package ships its own stylesheet, so its handles carry
their stylesheet's origin and a class from one origin never narrows a class from another; §1 rules 1, 2 and 4 apply unchanged.
Linked packages compile into the application's stylesheet and narrow normally.

### 4.6 One style object

The frontend records every field write in order, including the fields of a spread at the spread's position. A spread names
a style written as an object (`tx.style`, a `tx.create` member, `contract.style`) of the entry's modules: the fields it was
written with, read in its own module, take the spread's position and the spread's path (under `$name` and `[cond]` keys);
any other value spread is TX1002. A key's write position is its last write. The compiler merges the fields in that order
with `mergeAssignments`:

```ts
tx.style({ placeItems: "place-items-center", alignItems: "items-start" }) // narrowing: both apply
tx.style({ ...buttonBase, placeItems: "place-items-start" })            // the spread's alignItems is removed, silently
tx.style({ alignItems: "items-start", placeItems: "place-items-center" }) // alignItems has no effect: TX1212 (warning)
```

An explicit field that the same object removes entirely is reported as TX1212 (warning); a spread's fields are overridden
silently, because a style is spread to be overridden. A handle keeps its surviving fields in write order, so merging it again
changes nothing.

### 4.7 Bundles

A key's array value is a bundle: one unordered class list. Its classes are grouped by path (a class's variants and its
target), and each group is one assignment at the field's write position. `["p-4", "p-2"]` and `["p-2", "p-4"]` are the same
value and the stylesheet decides between them, so a bundle whose result depends on that order is TX1211. Two classes of a
bundle collide when, at the same target and condition, in some writing mode, their declarations have intersecting
longhands or helper variables and different values, unless:

- **Link.** One reads a custom property only the other writes (`backgroundImage: ["from-red-500", "via-white"]`: the
  stops `from-*` declares read the via stops only `via-*` writes; `transform: ["rotate-x-12", "skew-x-6"]`).
- **Reset modifier.** One writes a variable it reads itself, the other only writes it, and the writer is certified to win
  (`borderWidth: ["divide-x-2", "divide-x-reverse"]`).
- **Certified narrowing.** One footprint strictly contains the other's in every writing mode where they intersect, and the
  narrower wins the cascade, checked for the pair on the installed Tailwind (`["p-4", "pt-2"]`, `["p-4", "pt-2!"]`,
  `width: ["size-4", "w-8"]`; `["p-4!", "pt-2"]` is TX1211).

`boxShadow: ["shadow-sm", "ring-1", "ring-black/5"]` is accepted: the layers write different helper variables and declare the
same composed `box-shadow`. `boxShadow: ["shadow-sm", "shadow-lg"]` is TX1211: both write `--tw-shadow`. TX1211 applies only
inside one bundle. Fields of one style are ordered (§4.6) and never collide.

Under `utilities` an array is a bundle too: one assignment whose classes are one write, never remove each other, and are
checked by TX1211 (`utilities: ["[--card-gap:12px]", "[--card-pad:8px]"]`). Each class stays its own key against later
writes: a later `utilities: "[--card-gap:16px]"` removes the array's `[--card-gap:12px]` by §1 rule 2 and leaves the rest.
The merge key of a `utilities` assignment is `utilities.` followed by its classes (without variants) in UTF-8 order, joined
by a space. A marker (`group`, `peer`) in an array is not part of it: markers are their own append-only assignments (key
`null`, §4.1) and never enter a merge key. A class always shares its cells with itself, so §1 rule 2 already removes an
earlier copy of the same class; the key only has to be distinct.

## 5. Values

- **Tokens.** A token of namespace `N` named `n` under key `K` materializes on one utility root of `K`'s catalog classes.
  A root qualifies when the installed Tailwind takes the root's values from `N` (the design system lists `--N` among the
  root's value theme keys), its probe class `<root>-<n>` is valid and has key `K` at the element, and a contract that
  allows `K` alone admits it (§6). Among the qualifying roots, the one whose probe's cells contain every other probe's
  cells is chosen; when there is none, or no root qualifies, TX1263 lists the roots tried. So `boxShadow` + `--shadow-md` → `shadow-md` and + `--inset-shadow-sm` → `inset-shadow-sm`; `padding` +
  spacing → `p-*` (it contains `px-*`, `pt-*`, …); `width` + spacing → `w-*` (`size-*` also sets height, outside `width`);
  `borderColor` + color → `border-*` (`divide-*` styles the children); `filter` + `--blur-md` → `blur-md`; `flex` + a
  spacing token → TX1263 (`flex-*` takes no theme values); `boxShadow` + color → TX1263 (`shadow-*`, `inset-shadow-*`,
  `ring-*`, `inset-ring-*` and `ring-offset-*` each color a different layer: write the class).
- **Variables.** `tx.css.variable(K)` uses the dynamic template `<root>-(--…)` of the root the same rule selects, where a
  root qualifies when its probe `<root>-(--tx-probe)` is valid, has key `K`, reads `--tx-probe` and passes the same
  contract; TX1204 when no root qualifies.
- **`tx.member(property, value)`** aims a token or variable at one direction of a direction group:
  `padding: [tx.member("paddingInline", tokens.spacing.controlX), tx.member("paddingBlock", tokens.spacing.controlY)]`.
  `property` must be a directional property of the key's group (TX1203 otherwise); the same rule selects the root, with a
  contract that allows `property` alone, or TX1263. It is compile-time only.
- The compiler checks the key of every value it materializes, so a token, variable or member that lands outside the key is
  TX1203.

## 6. Style Contracts

A contract lists the keys a style may set: `tx.defineStyleContract("Card.xstyle", { keys: ["color", "padding"] })`.

A key allows its own CSS property: that property's longhands, or, for a direction group, the longhands of every directional
property in it. A contract admits a class when:

- the class has a key other than `utilities` and styles the element;
- every CSS-property cell of the class is covered by an allowed key's physical longhands in the same writing mode (paths and link marks do not distinguish policy coverage);
- every helper variable it writes is read only by allowed keys' properties (§3.3); a helper variable nothing reads is free.

So allowing `width` admits `w-4` and rejects `size-4`, which also sets height ("`size-4` also sets height; allow
`height`"); allowing `width` and `height` admits it. Allowing `alignItems` alone rejects `place-items-center`; allowing
`padding` admits `pt-2`; allowing `fontSize` alone rejects `text-sm/6`, which also sets the line height ("`text-sm/6` also
sets line-height; allow `lineHeight`"); allowing `boxShadow` admits `shadow-sm`, `ring-1` and `ring-black/5`; allowing
`fontWeight` admits `font-bold`. A class outside them is TX1301, naming the first property outside and its key. A class
that targets another element is TX1302 (`space-x-4`, `placeholder-gray-400`). Markers, `verbatim-only` utilities and the
other `utilities` classes are TX1304. A name that is not a key (§3.5) is TX1209.

Generated contract types use these same requirements, not an exact match between a policy key and an authoring key.
For example, `transition` admits classes under `transitionDuration` and `transitionTimingFunction`, and `flex` admits
classes under `flexGrow`, `flexShrink`, and `flexBasis`. Each finite catalogue class, including a modified class, carries
its interned admission signature. A policy's keys supply the union of their physical cells. Token and member values use
the class chosen by the provider-based token resolver. Open numeric and modifier forms use the signatures of observed
candidates; loose arbitrary values, important and variant spellings, and `tx.css.raw()` remain subject to compiler
validation. A known foreign-target variant is not available in a contract style.

## 7. Diagnostics

| Code | When | Fix-it |
|---|---|---|
| TX1203 | a class under the wrong key | names the class's key and why: "`size-4` sets width and height; its key is its first property: write it under `width`"; "`ring-2` sets box-shadow; write it under `boxShadow`"; "`placeholder-gray-400` sets color on `::placeholder`; write it under `color`"; "`border-2` sets border-width; write it under `borderWidth`" |
| TX1204 | a class whose key is not `utilities`, written under `utilities`; a variable without a template | names the class's key |
| TX1209 | a name that is not a key (`paddingTop`, `top`, `marginX`, `borderTop`, `shadow`, `size`) | "`paddingTop` is not a key: write its classes under padding, and the class keeps the direction." (a directional property names its direction group; any other name: "write each class under the CSS property it sets.") |
| TX1301 | a class under a Style Contract sets a property outside its keys | names the property and its key: "`text-sm/6` also sets line-height; allow `lineHeight`" |
| TX1211 | a bundle whose result depends on its array order (§4.7) | names both classes and the shared longhand |
| TX1212 (warning) | an explicit field of one style object that a later field removes entirely | names the later field |
| TX1213 (warning) | a narrowing overlap that fell back to whole removal because the order is not certified | names both classes |
| TX1214 (warning) | a class string that compiles under its key and that no generated type lists | names the class and the key; the fix is `tx.css.raw("…")` |

There is no "spans several families" rejection: every class has exactly one key.

## 8. Where the rules live in the code

- `@tailwind-x/model` owns the CSS property table `TX_CSS_PROPERTIES` and its additions, the key set (`TX_KEY_NAMES`,
  `isKeyName`), the direction groups, the vendor-name rule, the shorthand table, `authoringKey` (§3.1), the longhand
  functions contracts use, and `TX_KEY_MODEL_DIGEST` (a field of the schema hash payload).
- `Knowledge.fact` gives each class its key facts (architecture §4.2): its target, its properties in CSS order with their
  declarations, the readers of every helper variable it writes, its key, its links and its cells; certification flags
  come from the knowledge's certification index. Readers, certified defaults and value properties are computed once per
  stylesheet: Tailwind's own once per installed package (Level 1), the project's incrementally (Level 2).
- Typegen renders exactly the key set (§3.5); each key's literal union is the catalog classes whose key it is, plus one
  loose pattern per form ([keys reference](../reference/keys.md)), including `/`-modifier forms; a key with no catalog class gets the
  arbitrary-property pattern alone. Every key is declared alike (`Keys.<Name>` and `Keys.<Name>Forms`). Each key's doc
  block (at most 6 lines and `@see`, at most 480 bytes) states its CSS property (and "Experimental (MDN)" or
  "Obsolete (MDN)" from the pinned mdn-data), its classes by root (roots that style the element itself before those
  that style another element, a negative root right after its positive twin), an example class with its CSS (from the
  first root that styles the element and is not negative; an example written at another element names it), the other
  forms it takes, its related keys (a shorthand's longhands in the shorthand's order) and its MDN page; the merge rules
  are one primer on the style type.
  `utilities` lists the classes whose key is `utilities`.
- The residual bundle is `[key, classes, origin?]` with `key` the path-qualified merge key (`mergeCellKey(path, key)`, the
  path including a foreign target; for `utilities`, `utilities.<classes>` as in §4.7; `null` for markers and verbatim
  utilities) and each class `[candidate, cells, flags]` (flags: 1 important, 2 NARROWER, 4 NARROWABLE, 8 uncertified cascade (mixed priority or unproved declaration scope)). `origin` is present
  only on bundles of a precompiled package (architecture §12).
