# Combine styles

Use this when one element takes several styles: a base, a state, a variant, a caller's override.

## Example

```tsx file=src/Card.tsx
import { tx } from "@tailwind-x/core";

const styles = tx.create({
  card: { display: "grid", gap: "gap-2", padding: "p-4", borderRadius: "rounded-lg" },
  selected: { backgroundColor: "bg-sky-50", borderColor: "border-sky-500" },
  compact: { padding: "p-2" },
});

export function Card(props: { selected: boolean; compact: boolean }) {
  return (
    <article
      {...tx.props(
        styles.card,
        props.selected && styles.selected,
        props.compact && styles.compact,
      )}
    />
  );
}
```

`tx.props` returns `{ className }` (and `style` when a dynamic value is set). `tx.className` returns the class string. `false`, `null` and `undefined` are skipped, so `condition && style` works.

## Example: pass the combination on

`tx.props` applies styles to an element. To give a combination to another component, which takes a style and not DOM props, use `tx.compose`. It returns one style with the same merge rule.

```tsx file=src/Toolbar.tsx project=handoff
import { tx, type TxStyleHandle } from "@tailwind-x/core";

const styles = tx.create({
  bar: { display: "flex", gap: "gap-2" },
  item: { padding: "px-2" },
  first: { fontWeight: "font-semibold" },
  current: { backgroundColor: "bg-sky-100" },
});

function Item(props: { label: string; xstyle?: TxStyleHandle }) {
  return <button {...tx.props(styles.item, props.xstyle)}>{props.label}</button>;
}

export function Toolbar(props: { atHome: boolean; xstyle?: TxStyleHandle }) {
  return (
    <nav {...tx.props(styles.bar, props.xstyle)}>
      <Item label="Home" xstyle={tx.compose(styles.first, props.atHome && styles.current)} />
    </nav>
  );
}
```

On an element, write `tx.props(a, b)`; do not compose first. Use `tx.compose(a, b)` when the result is a style that goes elsewhere: an `xstyle` prop, a variable, an export or a recipe choice. `tx.compose` takes handles only, so a [run-time value](dynamic-values.md) goes to `tx.props`.

## The rule to remember

**A later style replaces an earlier one's whole key, at the variant paths it sets.**

- `styles.compact` sets `padding: "p-2"`, so it replaces the card's `p-4`, all four sides.
- A key holds every direction of its property: `padding` holds `p-4`, `px-4` and `pt-2`. A later `pt-2` alone leaves no padding on the other three sides.
- A variant path is its own assignment. A later base `backgroundColor` leaves an earlier `$hover` background in place; set `$hover` too to replace it.

When the operands are all static, or static behind a condition (`on && style`, `on ? a : b`, up to three conditions), the call folds to a literal at build time and ships no runtime.

## Both candidates on one key

Write them as one bundle:

```ts file=src/Box.ts css=p-4,pt-2
import { tx } from "@tailwind-x/core";

export const box = tx.style({ padding: ["p-4", "pt-2"] });
```

## Common failures

A bundle cannot set one longhand twice: TX1211.

```ts file=src/Twice.ts project=bundle expect=TX1211
import { tx } from "@tailwind-x/core";

export const twice = tx.style({ padding: ["p-4", "p-2"] });
```

A directional property is not a key: write `padding`, not `paddingTop` (TX1209).

```ts file=src/Member.ts project=member expect=TX1209
import { tx } from "@tailwind-x/core";

export const member = tx.style({ paddingTop: "pt-2" });
```

| Code | Cause | Fix |
| --- | --- | --- |
| TX1209 | A directional property (`paddingTop`, `marginX`) used as a key. | Use its key (`padding`, `margin`). |
| TX1211 | One bundle sets the same longhand twice. | Keep one candidate, or refine with a narrower one (`["p-4", "pt-2"]`). |
| TX1502 | A style passed to a raw class consumer (`className={style}`, `clsx(style)`). | Pass `tx.className(style)` or spread `tx.props(style)`. |
| TX1504 | A whole `tx.create` result passed as a style. | Pass one of its members (`styles.card`). |

More: [Composition](../styling.md#composition) in the styling guide.
