# Styling authoring

## Which call

| You want | Write | It gives |
| --- | --- | --- |
| Named styles for one module | `tx.create({ root: {…}, title: {…} })` | one handle per key |
| One style on its own | `tx.style({…})` | one handle |
| Fields that several styles share | a style, spread into each: `tx.style({ ...shared, … })` | its fields at the place of the spread ([Sharing styles](#sharing-styles)) |
| Classes, and inline style for run-time values, on an element | `<div {...tx.props(a, on && b)} />` | `{ className }`, plus `style` when a variable is bound |
| Only the class string | `tx.className(a, b)` | a string |
| One combined style to pass on, not apply yet | `tx.compose(a, b)` | one handle |
| Variants of a component | `tx.recipe({…})`, `tx.slotRecipe({…})` | [Recipes and slots](#recipes-and-slots) |
| A prop through which callers restyle a component | an open `xstyle?: TxStyleHandle`; a Style Contract only to restrict which keys callers may set | [When to use a contract](#when-to-use-a-contract) |

All three of `props`, `className` and `compose` merge by the same rule ([Composition](#composition)).

**`tx.props(a, b)` or `tx.compose(a, b)`?** To style an element, pass the handles to `tx.props`: it returns the element's `{ className }`, and `style` when a run-time value is bound. Prefer `tx.compose` only when the combination is itself a style that goes somewhere else: an `xstyle` prop, a variable, an export, a recipe choice. `tx.props` returns props, not a handle, so it cannot be passed on. `tx.compose` accepts no bound run-time value; those go to `tx.props`. A task example is in [Combine styles](tasks/composition.md#example-pass-the-combination-on).

## Typed styles

This guide's token examples use these declarations:

```ts file=src/design.tokens.ts
import { tx } from "@tailwind-x/core";

export const tokens = tx.defineTokens({
  color: { surface: tx.token(), foreground: tx.token() },
  spacing: { controlX: tx.token(), controlY: tx.token() },
});

export const appTheme = tx.createTheme(tokens, {
  color: { surface: "#ffffff", foreground: "#111111" },
  spacing: { controlX: "1rem", controlY: "0.5rem" },
});
```

```ts file=src/styles.ts
import { tx } from "@tailwind-x/core";
import { tokens } from "./design.tokens.js";

export const styles = tx.create({
  root: {
    display: "flex",
    backgroundColor: tokens.color.surface,
    color: tokens.color.foreground,
  },
});
```

A token reference is not a class string. The compiler turns it into a class from the key it is written under: `backgroundColor` + `tokens.color.surface` becomes `bg-surface`, `padding` + spacing becomes `p-*`, and `flexBasis` + spacing becomes `basis-*`. `flex` takes no spacing token and reports `TX1263`. To aim a token or variable at one directional property of a key's direction group, name that property with `tx.member` (the rule is in [keys and merging](../reference/keys-and-merging.md#5-values)):

```ts file=src/button.ts
import { tx } from "@tailwind-x/core";
import { tokens } from "./design.tokens.js";

export const button = tx.style({
  padding: [
    tx.member("paddingInline", tokens.spacing.controlX),
    tx.member("paddingBlock", tokens.spacing.controlY),
  ],
});
```

This materializes `px-control-x py-control-y`. The generated types list the directions and token namespaces each key accepts; a property outside the key's group, or the key itself, is TX1203.

`tx.style()` creates one handle. To share part of a style between handles, [spread one style into the others](#sharing-styles).

### Keys

A key is the CSS property a class sets, named as in CSS-in-JS, and direction stays in the class. `padding` holds `p-4`, `px-4` and `pt-2`; `inset` holds `inset-0` and `top-2`; `borderRadius` holds `rounded-lg` and `rounded-tl-sm`. Every other CSS property is its own key, even when a shorthand covers it: `alignItems: "items-center"`, `flexBasis: "basis-1/2"`, and the shorthand's own classes under the shorthand (`placeItems: "place-items-center"`, `flex: "flex-1"`). Border widths, styles and colors are three keys (`borderWidth`, `borderStyle`, `borderColor`), so a later `borderColor` keeps the width. A class that sets several properties goes under its lead property: `width: "size-4"`, `overflow: "truncate"`, `position: "sr-only"`, `lineClamp: "line-clamp-3"`. A class that styles another element goes under what it sets there: `margin: "space-x-4"`, `color: "placeholder-gray-400"`. A directional property name such as `paddingTop` or `marginX` is not a key (TX1209), and a class written under the wrong key names the key it belongs to (TX1203). The [keys reference](../reference/keys.md) lists the keys that are easy to guess wrong and [which `@theme` namespace feeds each key](../reference/keys.md#where-a-keys-values-come-from). The design is in [keys and merging](../architecture/keys and merging.md).

### Property candidate bundles

Every generated property accepts one candidate or a shallow candidate array. Use an array when one CSS property needs more than one Tailwind utility:

```ts file=src/focus-ring.ts
import { tx } from "@tailwind-x/core";

export const focusRing = tx.style({
  boxShadow: ["ring-2", "ring-blue-300"],
});
```

The array is one property assignment, not two independent assignments. It must be non-empty and may not contain nested arrays or non-property values. The installed Tailwind parser reads the candidates; duplicates within the array are emitted once. A later style at the exact same variant path and key replaces the entire earlier bundle.

A bundle is unordered, so it may not set one longhand twice: `padding: ["p-4", "p-2"]` and `padding: ["ps-4", "pl-2"]` are TX1211. A shorthand refined by a narrower candidate is fine when the narrower one wins the cascade, as `padding: ["p-4", "pt-2"]` does in either order. Candidates that cooperate through a variable, such as `boxShadow: ["shadow-sm", "ring-1", "ring-black/5"]`, are one assignment.

A key's value is written in place: a class string, `tx.css.raw("…")`, a token, a variable's `.ref`, `tx.member(…)`, or an array of these. A `const` that holds classes is not read through: `boxShadow: ring` with `const ring = ["ring-2", "ring-blue-300"] as const` is TX1001, and `tx.css.raw()` outside a key's value is TX1003. To share classes, [spread a style](#sharing-styles) or reuse one.

## Variants

Known project variants appear as `$hover`, `$focusVisible`, `$dark`, `$md`, and other generated keys: every named variant your Tailwind writes a rule for, one level of compound variants included (`$groupHover`, `$notHover`). Any other segment is a `tx.condition()`. Every child has the same style type; TX does not limit how deeply conditions nest.

```ts file=src/icon.ts
import { tx } from "@tailwind-x/core";

const childSvg = tx.condition("[&>svg]");

export const icon = tx.style({
  $hover: {
    [childSvg]: {
      opacity: "opacity-80",
    },
  },
});
```

`tx.condition()` accepts exactly one static condition segment, declared as a top-level `const`: `tx.condition("md:hover")`, an empty segment or a second argument is TX1102, and a segment that is not a string literal is TX1001. A colon inside brackets belongs to the segment (`tx.condition("has-[:checked]")`). A computed key of a style must name a `tx.condition()` (TX1004), and its nested style is checked like a `$name` block. A variant that parses and writes no rule (`group-not-hover`) is TX1202, in either form. Source nesting order is preserved because `md:hover:*` and `hover:md:*` are not interchangeable: `{ $md: { $hover: … } }` emits `md:hover:` and `{ $hover: { $md: … } }` emits `hover:md:`.

## Explicit property candidates and unclassified utilities

`tx.css.raw(candidate)` is the typed property-context escape. It records explicit author intent, but TX still checks it: the exact current Tailwind state must accept the candidate, it must belong to the key it is written under (TX1203), and any Style Contract still applies.

Every spelling of a Tailwind class works in the key its utility belongs to ([keys reference](../reference/keys.md)):

```ts file=src/badge.ts
import { tx } from "@tailwind-x/core";

export const badge = tx.style({
  backgroundColor: ["bg-white", "hover:bg-red-50"], // a variant prefix is the nested form
  color: "text-red-500/80",                         // opacity modifier
  padding: "p-13",                                  // bare value
  width: "w-3/7",                                   // fraction
  margin: "!m-2",                                   // important, either position
  borderColor: "border-[#123456]",                  // arbitrary value
});
```

A variant prefix in a value compiles exactly as the nested form: `backgroundColor: "hover:bg-red-50"` is `$hover: { backgroundColor: "bg-red-50" }`, with the same variant checks. A bundle may mix paths, and each path is its own assignment. The important flag is accepted before or after the utility; the emitted class is the one the installed Tailwind prints.

With `prefix(tw)` in the CSS entry, write Tailwind's prefixed spelling:

```css file=src/styles.css project=prefix
@import "tailwindcss" prefix(tw);
```

```ts file=src/prefixed.ts project=prefix css=tw:p-4
import { tx } from "@tailwind-x/core";

export const box = tx.style({ padding: "tw:p-4" });
```

A plain CSS value is not a class:

```ts file=src/plain.ts project=plain-css expect=TX1201
import { tx } from "@tailwind-x/core";

export const box = tx.style({ padding: "1rem" });
```

Direct Tailwind arbitrary literals are enabled by default. This includes arbitrary properties (`[mask-type:luminance]`), arbitrary values (`bg-[#fff]`, `bg-(--brand)`), and arbitrary modifiers (`bg-red-500/[37%]`) as classified by Tailwind's own parsed candidate model.

When `strict.disableArbitraryLiteral` is explicitly `true`, only direct property literals containing an arbitrary property, value, or modifier are rejected. `tx.css.raw("bg-[#fff]")` remains the explicit property-context escape under every policy. `strict: true`, omission, and explicit `false` keep arbitrary literals enabled.

The generated types list each key's catalog classes exactly, so editor completion offers them and a typo in a catalog class is a type error. The catalog is every class Tailwind names or registers, each checked by compiling it, so it holds classes Tailwind's own completion leaves out (`rounded`, `filter-none`). Other spellings are typed by pattern: the important flag, variant prefixes and arbitrary forms by one loose pattern, and modifiers, bare values and fractions by the utility roots whose values land in the key. A pattern can accept a string the compiler then rejects; the build fails with a located diagnostic that names the candidate (`p-banana!` is TX1202 with the nearest catalog class).

A class of a plugin that cannot be listed (a `matchUtilities()` value that is not an enumerable property) still compiles, but it is in no generated type. The build warns with TX1214 and names the fix: `tx.css.raw("…")` has the same type under every key, and the compiler checks the class and its key as usual.

The `utilities` field holds the classes that set no CSS property: the `group` and `peer` markers, custom properties nothing reads (`[--card-gap:12px]`), arbitrary properties that are not standard CSS (`[-webkit-tap-highlight-color:transparent]`), and project utilities marked `verbatim-only`. Every other class has a key, including one that sets several properties (`width: "size-4"`) or styles another element (`margin: "space-x-4"`); written under `utilities`, it is TX1204, which names its key:

```ts file=src/utilities.ts
import { tx } from "@tailwind-x/core";

export const card = tx.style({
  display: "grid",
  utilities: "[--card-gap:12px]",
});

export const row = tx.style({
  utilities: ["group", "[-webkit-tap-highlight-color:transparent]"],
});
```

The field accepts one class or a non-empty shallow array. `utilities` is not one key: each of its classes is its own key, so a later `utilities` write replaces only the same class, and a later class that writes the same custom property removes it (the shared-write rule of [Composition](#composition)). Empty, nested or dynamic entries reject the whole field.

The `group` and `peer` markers, also named (`group/item`, `peer/field`), are written here too: `{ utilities: ["group"] }` on the parent lets a child's `$groupHover` apply. A marker emits no CSS and belongs at the root of a style; under a variant, written or prefixed, it is TX1205.

Raw Tailwind remains available:

```tsx file=src/raw.tsx css=grid,gap-6
<div className="grid grid-cols-[24rem_1fr] gap-6" />
```

Raw class strings do not take part in TX merging or Style Contracts. Raw scanning is Tailwind's full scan: every file the entry admits is scanned in full, with only TX's own style expressions blanked: each `tx.*` call and each contract value `contract.style({…})`. A raw class is found wherever its text is in a scanned file — a JSX `className` or `class` attribute, a variable, a template literal, a comment, a sample string. TX does not restrict the scan to particular positions or filter what Tailwind's scanner finds. A class string assembled only at run time is not in the source, so no scanner can see it; plain Tailwind has the same limit. Files outside the entry's `include` globs are not scanned unless a Tailwind `@source` names them, and named files are scanned in full.

`className` is an explicit interoperability escape outside Style Contract guarantees. TX does not reorder or override raw classes; when TX and raw classes affect the same CSS declaration, the actual stylesheet cascade decides the result.

## Korean text

Browsers break Korean text between any two syllables unless told otherwise, so a narrow card splits words in the middle. Keep words whole, and let only a token longer than its line break:

```ts file=src/korean.ts css=break-keep,break-words,min-w-0
import { tx } from "@tailwind-x/core";

export const koreanText = tx.style({
  wordBreak: "break-keep", // word-break: keep-all
  overflowWrap: "break-words", // overflow-wrap: break-word
});

// A flex or grid child: also let it shrink below its longest token.
export const koreanRowText = tx.style({
  wordBreak: "break-keep",
  overflowWrap: "break-words",
  minWidth: "min-w-0", // min-width: 0
});
```

`break-keep` breaks only at spaces and punctuation. `break-words` lets a token that is longer than its line, such as a long URL or a compound term, break instead of overflowing the card. Tailwind 4.3 lists the class as `wrap-break-word` but still compiles `break-words`, so this spelling works on the whole Tailwind 4 range. The two classes are two keys, so a later style that sets one keeps the other, in either order.

`break-words` does not lower an element's minimum width, so a child of a flex row or grid cell that holds a long token still stretches past its row: `min-w-0` lets it shrink. On Tailwind 4.1 and later, `overflowWrap: "wrap-anywhere"` (`overflow-wrap: anywhere`) lowers the minimum width in place of `break-words` and `min-w-0`; it does not exist on Tailwind 4.0.

## Dynamic values

```tsx file=src/bar.tsx
import { tx } from "@tailwind-x/core";

const progress = tx.css.variable("width", { name: "progress" });

const styles = tx.create({
  bar: { height: "h-2", backgroundColor: "bg-blue-500", width: progress.ref },
});

export function Bar({ percent }: { percent: number }) {
  return <div {...tx.props(styles.bar, progress.set(`${percent}%`))} />;
}
```

`progress.ref` makes the style read the variable and `progress.set(...)` writes it. A value that is set but read by no style has no effect: the bar above would have no width without `width: progress.ref`. The compiler emits a static utility that references a stable custom property, `--tx-<namespace>-<name>`. The namespace is the project's package name in lowercase letters, digits and dashes (`@acme/ui` gives `--tx-acme-ui-progress`), or the entry ID when the project has no package name, so a linked package's variables keep their package's names in any application, whatever its entries are called. The declared variable name is an entry-wide CSS custom-property identity: two declarations (of different keys, or a linked package's variable) may not collapse to the same CSS property. Such a collision fails the build (TX1703) instead of dropping one runtime value. Runtime code binds only the value; it does not build selectors, utilities, or stylesheets.

Declare a variable as a top-level `const` (TX1003 elsewhere) with a static name: a letter or `_` first, then letters, digits, `_` or `-` (TX1001; an empty name is TX1202). Its key must be one whose Tailwind utility takes a variable, such as `width`, `padding` or `color`: the generated types list them, and any other key (`display`, or `fontSize`, whose `text-(--…)` is a color) is TX1204. `progress.ref` is read only under its own key (TX1203 elsewhere), alone or in an array beside classes, at any variant path. For one direction of a direction-group key, aim the reference with `tx.member`: `padding: tx.member("paddingInline", pad.ref)` writes `px-(--tx-…-pad)`. `.set(value)` goes to `tx.props` only; in `tx.className` or `tx.compose` it is TX1001.

## Composition

`tx.compose()` and `tx.className()` accept handles, `false`, `null`, `undefined`, and nested arrays only; a variable binding there is a type error. `tx.props()` is the sole full resolver and additionally accepts same-entry variable bindings; it returns `className` plus `style` only when bindings are present.

The merge rule is **last write wins, class by class** ([keys and merging](../reference/keys-and-merging.md#1-the-two-rules)). A later write of a key replaces the earlier one's whole key at the same variant path, even when the two chose different Tailwind classes. A later class also removes an earlier class in any other key that writes one of the same CSS properties or helper variables, unless it only narrows that class: then both stay and the later class wins what it sets. So `width: "w-8"` after `width: "size-4"` leaves a 32px width and no height, while `height: "h-2"` after `width: "size-4"` keeps both (16px × 8px). Removal never depends on Tailwind's stylesheet; only narrowing does, and only where the installed Tailwind's order is certified.

```tsx file=src/composition.tsx
import { tx } from "@tailwind-x/core";

const card = tx.style({ padding: "p-4", color: "text-gray-900" });
const compact = tx.style({ padding: "pt-2" });

// "text-gray-900 pt-2": padding is one key, so `pt-2` replaces `p-4` entirely
// and the card loses its padding on the other three sides.
export const className = tx.className(card, compact);
```

Write `{ padding: ["p-4", "pt-2"] }` as one bundle when both classes are meant to apply: direction stays in the class, so there is no `paddingTop` key to write separately. Each `utilities` class is its own key, and exact duplicate classes are emitted once.

**Each variant path is its own assignment.** A later style replaces only the assignments at its own variant paths: a base `backgroundColor` replaces the earlier base `backgroundColor`, and leaves the earlier `$hover` or `$md` one in place. Both classes then stay on the element, and the CSS decides which applies, exactly as for the same two classes in plain Tailwind:

```tsx file=src/variants.tsx
import { tx } from "@tailwind-x/core";

const button = tx.style({ backgroundColor: "bg-blue-600", $hover: { backgroundColor: "bg-blue-700" } });
const danger = tx.style({ backgroundColor: "bg-red-600" });

// "hover:bg-blue-700 bg-red-600": red at rest, blue on hover.
tx.className(button, danger);

const roomy = tx.style({ padding: "p-4", $md: { padding: "p-10" } });
const tight = tx.style({ padding: "p-1" });

// "md:p-10 p-1": 4px below md, 40px from md up, whatever the order,
// because Tailwind's md: rule comes after its base rule.
tx.className(roomy, tight);
```

To replace a state or breakpoint too, set it at that path: `tx.style({ backgroundColor: "bg-red-600", $hover: { backgroundColor: "bg-red-700" } })`. Which of two different paths wins (`$md` against the base, `$md: { $hover }` against `$hover: { $md }`) is Tailwind's rule order and specificity, the same in tx as in a plain `class` attribute.

The same rule applies wherever styles meet: later arguments of `tx.props` / `tx.className` / `tx.compose`, a recipe's variants and caller handles, and a component's `xstyle`.

### Passing styles around

A style from `tx.create`, `tx.style`, `tx.compose` or a Style Contract is an ordinary value. You can:
- alias it or branch on it;
- return it from a helper;
- pass it as an argument or a component prop;
- keep it in an array, an object or a variant map;
- use it as a default;
- import it from another module.

```tsx file=src/passing.tsx
import { tx, type TxStyleHandle } from "@tailwind-x/core";

const styles = tx.create({
  base: { display: "flex", padding: "p-2" },
  active: { color: "text-black" },
  idle: { color: "text-gray-500" },
});

const pick = (active: boolean) => (active ? styles.active : styles.idle);

function Button({ xstyle }: { xstyle?: TxStyleHandle }) {
  return <button {...tx.props(styles.base, xstyle)} />;
}

export const Usage = ({ isActive }: { isActive: boolean }) => <Button xstyle={pick(isActive)} />;
```

`xstyle` is merged last, so the caller's key replaces the component's own: an `xstyle` that sets `padding` replaces all of the component's `padding`, not only the side it names. It replaces the component's key at the paths it sets and no others: a base `backgroundColor` in `xstyle` leaves the component's `$hover` background in place, so the button still changes to the component's hover color. Pass the `$hover` (or `$md`, `$dark`, …) value in `xstyle` as well to replace that state too (see [Composition](#composition)).

When every operand of `tx.props`, `tx.className` or `tx.compose` is statically known, the call is folded at build time and the module imports no TX runtime. So is a `tx.props` or `tx.className` call whose operands are static behind up to three flat conditions (`on && style`, `on ? a : b`): it folds to a table of literals indexed by the conditions, each evaluated once. A read of a style imported from another module folds in both development and production. The session tracks its dependencies, so editing that module rebuilds every reader that folds it. Otherwise the call runs a small merge helper, with the same last-wins result per key. When every operand is `false`, the result is the empty style.

A style is not a class string. Passing one to a raw class consumer is TX1502. The raw class consumers are a JSX `className`, a `className` or `class` property, `clsx`, `classnames`, `cx`, `cva`, `twMerge`, and a tagged template. The compiler follows the module's own aliases, helpers, parameters, closures and containers to find this. Pass the output instead: `className={tx.className(pick(on))}` and `{...tx.props(pick(on))}` are the supported forms.

A whole `tx.create` result or slot-recipe result is a container, not a style. Pass one of its members. Passing a proven container is TX1504.

The check is static and covers one module. A style that reaches a raw consumer through a path it does not follow is unsupported, and can produce real class strings outside TX's merge guarantees. Such paths are:
- a helper imported from another module;
- an unknown function receiving it as an argument, as in `[style].map(clsx)`;
- a property written to an object and read back elsewhere.

## Sharing styles

A style written as an object can be spread into another style at any path: a `tx.style({…})`, a member of `tx.create({…})`, or a contract value `contract.style({…})`. The spread puts the fields the style was written with at its place, so under a `$hover`, `$md` or `[cond]` key each field takes that path. A key written after the spread replaces the spread one by the [merge rule](#composition), and no information note is reported for it.

```tsx file=src/sharing.tsx
import { tx } from "@tailwind-x/core";

const interactive = tx.style({
  cursor: "cursor-pointer",
  $hover: { opacity: "opacity-90" },
});

export const button = tx.style({ ...interactive, display: "inline-flex" });
export const link = tx.style({ ...interactive, color: "text-blue-600" });
export const wide = tx.style({ $md: { ...interactive } });
```

The shared style is a style too: `tx.props(interactive)` applies it. It is checked where it is declared, so a mistake in it is reported there, once, however often it is spread. Like every declared style, its classes are in the CSS, even where every style that spreads it replaces them. It may come from another module of the same entry. Spread into `contract.style({…})`, its fields are checked against that contract's keys, and a field the contract refuses (TX1301) is reported at that spread, since the shared style is valid on its own. A style that spreads itself, directly or through another style, is TX1005.

A spread reads the object a style was written with, so only such a style is spread. Spreading anything else is TX1002: a `tx.compose` result, a recipe call, a whole `tx.create` result (spread one of its members), a style of a linked package, a plain object (`as const` or not), or a run-time value. A run-time choice (`...(on ? a : b)`) is TX1006: pass the choice to `tx.props(on ? a : b)`. To combine finished styles, pass them to `tx.props(a, b)`, `tx.className(a, b)` or `tx.compose(a, b)`. `tx.style()` and each `tx.create()` member take an object written in place: `tx.style(handle)` is TX1001, and `tx.style({ ...handle })` is the way to copy a style.

## Recipes and slots

A recipe turns a component's variants into styles. Every `base`, choice and compound `use` is a declared handle or an inline `tx.style({...})` call. A plain object such as `{ color: "text-white" }` is a type error, and the build rejects it as TX1006 at that field: wrap it in `tx.style(...)`. Only the empty choice `{}` may be written bare.

```tsx file=src/button-recipe.tsx
import { tx, type TxStyleHandle } from "@tailwind-x/core";

const button = tx.recipe({
  base: tx.style({ display: "inline-flex", padding: "p-3", borderRadius: "rounded-md" }),
  variants: {
    tone: {
      primary: tx.style({ backgroundColor: "bg-blue-600", color: "text-white" }),
      quiet: tx.style({ backgroundColor: "bg-transparent", color: "text-gray-700" }),
    },
    size: {
      sm: tx.style({ padding: "p-2" }),
      lg: tx.style({ padding: "p-4" }),
    },
    full: { true: tx.style({ width: "w-full" }), false: {} },
  },
  defaultVariants: { tone: "primary", size: "sm", full: false },
  compoundVariants: [
    { when: { tone: "quiet", size: "lg" }, use: tx.style({ fontWeight: "font-semibold" }) },
  ],
});

export function Button(props: {
  tone?: "primary" | "quiet";
  size?: "sm" | "lg";
  full?: boolean;
  xstyle?: TxStyleHandle;
}) {
  const { xstyle, ...choice } = props;
  return <button {...tx.props(button(choice), xstyle)} />;
}
```

Choices are checked against the axes: `size: "xl"` is a type error. `tx.Infer<typeof button>` gives the choice props; it works the same from an entry's facade (`import { tx } from "@tailwind-x/core/entries/admin"`). `variants` may be left out: `tx.recipe({ base })` is a recipe with no axes. The merge rule above holds across the whole recipe: the `size` choice's `padding` replaces the base's, and the caller's `xstyle` replaces both. A caller `padding: "pt-2"` leaves the button with only a top padding.

A slot recipe does the same for a fixed set of named slots. Each slot gets its own handle, and a caller overrides one slot by name:

```tsx file=src/card-recipe.tsx
import { tx, type TxStyleHandle } from "@tailwind-x/core";

const card = tx.slotRecipe({
  slots: ["root", "title"],
  base: {
    root: tx.style({ display: "grid", gap: "gap-2", padding: "p-4" }),
    title: tx.style({ fontWeight: "font-medium" }),
  },
  variants: {
    tone: {
      alert: { root: tx.style({ backgroundColor: "bg-red-50" }), title: tx.style({ color: "text-red-700" }) },
      calm: {},
    },
  },
  defaultVariants: { tone: "calm" },
});

export function Card(props: { tone?: "alert" | "calm"; xstyle?: TxStyleHandle }) {
  const slots = card({ tone: props.tone }, { root: props.xstyle });
  return (
    <section {...tx.props(slots.root)}>
      <h3 {...tx.props(slots.title)} />
    </section>
  );
}
```

Recipes resolve in deterministic order: base, variant axes in declaration order, compound variants in declaration order, then caller handles; each later step replaces an earlier key whole. A recipe's `base`, choices and compound `use` accept declared handles and inline `tx.style({...})` calls alike; an inline Style Contract `style` call must be declared as a module-scope const first (TX1003). Inline `tx.style` calls need the recipe to be its declaration's initializer (`const button = tx.recipe(...)`, also under `as` or `satisfies`); a recipe inside an object holding inline styles is TX1006. They do not generate a CSS cross-product. Slot recipes apply the same rule independently to a fixed set of slots. All participating handles must belong to the same entry.

When a recipe selection selects nothing, the call returns the empty style; a slot recipe does so per slot. An empty `tx.compose()` is the empty style too.

A choice written as `{}` (`open: { true: opened, false: {} }`) adds no style. Recipe and slot axes and choices are exact literals. A choice key named `'true'` or `'false'` is selected with a boolean at the call site; all other choices keep their literal strings. Defaults and compound `when` values cannot introduce unknown axes or choices (TX1006). Axis, choice and slot names are written statically (a computed name is TX1004), and the options are only `base`, `variants`, `defaultVariants`, `compoundVariants` and, for a slot recipe, `slots`, a non-empty array of string literals (TX1001). A slot recipe's parts name only its slots (TX1006). A recipe is not a style: passing it where a style goes, `tx.props(button)`, is TX1006; call it.

## Style Contracts

A component's `xstyle` is an open `TxStyleHandle` by default: a caller may pass any style, and its keys replace the component's own (see [Passing styles around](#passing-styles-around)). To let callers set only some keys, declare a Style Contract with `tx.defineStyleContract(name, { keys })`, type the prop `tx.Infer<typeof contract>`, and have callers build their values with `contract.style({...})`. A value that sets anything outside the keys fails in the caller's build (TX1301). A contract value styles the element that takes it, under any condition.

```ts file=src/input.ts
import { tx } from "@tailwind-x/core";

export const inputXstyle = tx.defineStyleContract(
  "@acme/react/Input.xstyle",
  {
    keys: ["backgroundColor", "color", "borderColor", "boxShadow"],
  },
);

export type InputXstyle = tx.Infer<typeof inputXstyle>;

export interface InputProps {
  xstyle?: InputXstyle;
}

export const inputBase = inputXstyle.style({
  backgroundColor: "bg-surface",
  color: "text-foreground",
});
```

The component applies the contract's base and the caller's value:

```tsx file=src/field.tsx
import { tx } from "@tailwind-x/core";
import { inputBase, type InputProps } from "./input.js";

export function Field(props: InputProps & { label: string }) {
  return <input aria-label={props.label} {...tx.props(inputBase, props.xstyle)} />;
}
```

A caller builds its value with the contract and passes it to the component:

```tsx file=src/danger.tsx
import { tx } from "@tailwind-x/core";
import { inputXstyle } from "./input.js";

export const danger = inputXstyle.style({
  borderColor: "border-red-500",
  $focusVisible: { borderColor: "border-red-700" },
});

// inputXstyle.style({ padding: "p-8" }) fails the build with TX1301:
// padding is not one of the contract's keys.
```

### When to use a contract

Use one when callers should change a bounded part of a component, as in a design system whose button lets an application recolor it but not re-space it. Use one also to protect a key on every variant path. Ordering styles after `xstyle` cannot do that, because `xstyle` replaces the component's keys only at the paths it sets: a component's `$focusVisible` ring stays in place when a caller sets a base `boxShadow`, and a caller's `$dark: { $focusVisible: { boxShadow: … } }` is a different path of the same key, so it survives beside the component's own and can switch the ring off in dark mode. A contract that does not list `boxShadow` rejects the key on every path (base, `$focusVisible`, `$dark: { $focusVisible: … }`).

Do not use one inside an application, where one team owns both the component and its callers: an open `xstyle` is the right default there.

### What a contract allows

`keys` is a required non-empty array of key names written as literals. A name that is not a key, including `utilities` and directional names such as `paddingInline`, is TX1209; any other option (`families` among them), an empty list or a non-literal is TX1001. A key allows its own CSS property's longhands, and for a direction group those of every direction: a contract on `borderColor` admits `border-t-red-500`, one on `padding` admits `pt-2`. A class is admitted only when every property it sets is allowed ([keys and merging §6](../reference/keys-and-merging.md#6-style-contracts)): allowing `width` rejects `size-4`, which also sets height ("allow `height`"), and allowing `fontSize` alone rejects `text-sm/6`, which also sets line-height. A property outside the keys is TX1301, naming the property and its key, on every variant path.

Every condition is allowed: a contract value may use `$hover`, `$focusVisible`, `$dark`, `$md`, and any media, supports or container condition, nested as deep as you like. Only the keys are checked.

A contract value styles the element itself, so a variant that targets another element is rejected: a descendant or sibling (`tx.condition("[&>svg]")`) or a pseudo-element (`$before`, `$placeholder`) fails with TX1302, `Contract <name> styles the element itself; "<class>" targets <target>.`, and so does a class that styles another element (`color: "placeholder-gray-400"`). Style that element in the component, or give it a style of its own. A `utilities` class or marker is TX1304 and a `tx.css.variable()` reference is TX1305; each is always rejected. TX checks every variant with Tailwind's own compile of the class, so what a contract refuses is another element (TX1302). An arbitrary condition without `&`, such as `tx.condition("[.theme-x]")`, is a condition on the element itself (Tailwind writes it `&:is(.theme-x)`), and a contract takes it. TX1105 is kept only for a variant whose compiled selector has no `&` at all. The value merges like any other style; policy is checked at build time, not in the browser.

`tx.Infer` receives the contract artifact itself through `typeof inputXstyle`; passing `typeof inputXstyle.style` is intentionally rejected. A plain `TxStyleHandle`, or a value of another contract, is a type error for a prop typed `tx.Infer<typeof inputXstyle>`. `tx.compose` of values of one contract (with `false`, `null` or `undefined` among them) is a value of that contract; composed with an open handle or another contract's value, it is a plain handle. The same helper infers recipe and slot-recipe call inputs.

A contract certifies only through a direct `c.style(...)` call that is the whole initializer of a top-level `const` (parentheses and type assertions around the call aside), wherever the contract is declared: in the same module, in another module of the project, or in a linked package. Any other use of the contract fails the build with TX1003: the call in a function or arrow body, in JSX, or as an argument of another call such as `tx.props(c.style({...}))`; element access (`c["style"]`); destructuring (`const { style } = c`); a wrapped receiver (`(c as any).style`, `c!.style`); or the contract passed or stored as a value. Re-exporting a contract (`export { c }`) and `typeof c` are not uses. A contract has `style()` and nothing else: any other method is TX1006. TX declarations are named exports: `export default c` of a contract or style is TX1003 naming that fix. Declare the certified value once at the top level and use it where you need it:

```tsx file=src/inline.tsx
import { inputXstyle } from "./input.js";
import { Field } from "./field.js";

const inlineInput = inputXstyle.style({ borderColor: "border-red-500" });
export const InlineField = () => <Field label="Inline" xstyle={inlineInput} />;
```

A Style Contract exported by a linked package works the same way. An application that imports it (`import { inputXstyle } from "@acme/ui"`) and calls `inputXstyle.style({...})` has the call checked at compile time against the package's published keys: a key the contract does not list fails the application's build (TX1301), and a variant that targets another element is TX1302. The contract is the one the imported name designates: the import follows the package's own exports, renames and re-exports to the module that defines it, and works through the application's own re-exports too. A namespace import designates the contract too: `import * as ui from "./input.js"` and a top-level `const quiet = ui.inputXstyle.style({...})` is certified like a named import's call, and the placement rule is the same (`tx.props(ui.inputXstyle.style({...}))` is TX1003).
