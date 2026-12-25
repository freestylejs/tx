# States, breakpoints and raw Tailwind

Use this to style a state (`hover`), a breakpoint (`md`), dark mode, or any Tailwind condition, and to mix plain Tailwind classes with TX styles.

## Example

```tsx file=src/Link.tsx
import { tx } from "@tailwind-x/core";

const childIcon = tx.condition("[&>svg]");

const styles = tx.create({
  link: {
    color: "text-blue-600",
    textDecorationLine: "underline",
    $hover: { color: "text-blue-800" },
    $focusVisible: { outlineStyle: "outline-solid" },
    $md: { fontSize: "text-lg" },
    $dark: { color: "text-blue-300" },
    [childIcon]: { width: "w-4", height: "h-4" },
  },
});

export function Link(props: { href: string; label: string }) {
  return (
    <a href={props.href} {...tx.props(styles.link)}>
      {props.label}
    </a>
  );
}
```

- Every Tailwind variant your project knows is a `$` key: `$hover`, `$focusVisible`, `$md`, `$dark`, `$groupHover`, … The generated types list them.
- Nesting order is kept: `$md: { $hover: … }` is `md:hover:`, not `hover:md:`.
- `tx.condition("[&>svg]")` names one Tailwind condition the `$` keys do not cover, such as an arbitrary variant.
- A value can carry a variant prefix: `backgroundColor: "hover:bg-red-50"` is `$hover: { backgroundColor: "bg-red-50" }`.

## Raw Tailwind beside TX

A plain class string works where a class goes:

```tsx file=src/Layout.tsx
import { tx } from "@tailwind-x/core";

const styles = tx.create({ main: { padding: "p-6" } });

export function Layout(props: { wide: boolean }) {
  return (
    <div className={props.wide ? "grid grid-cols-[24rem_1fr] gap-6" : "grid gap-4"}>
      <main {...tx.props(styles.main)} />
    </div>
  );
}
```

## The rule to remember

**TX scans your source the way Tailwind does: every admitted file in full, with only TX's own style expressions blanked out.**

- A raw class is found wherever its text is in a scanned file: a `className` or `class` attribute, a variable, a template literal, a comment, a sample string. TX does not restrict the scan to particular positions, and it does not filter what Tailwind's scanner finds.
- TX's own style expressions are blanked before the scan, so a class written inside `tx.create`, `tx.style` or a contract value `contract.style({…})` is not read twice as a raw class. A `.style({…})` call whose receiver is no Style Contract is not TX's, and is scanned like any other code.
- A class string assembled only at run time (`"p-" + size`, a value read from the server) is not in the source, so no scanner can see it. Plain Tailwind has the same limit. Write the complete class in the source if it must ship.
- Files outside your entry's `include` globs — an HTML entry, a template, a folder of generated markup — are not scanned. Name them with a Tailwind `@source` in your CSS entry; those files are then scanned in full:

```css
@import "tailwindcss";
@source "./legacy";
@source "../index.html";
```

- TX does not merge raw classes: when a raw class and a TX style set the same CSS property, the stylesheet's cascade decides, as in plain Tailwind.

## Common failures

A variant that targets another element belongs in `tx.condition`, not in a key: an unknown `$` key is a type error, and the build rejects it (TX1101).

```ts file=src/Unknown.ts project=unknown expect=TX1101
import { tx } from "@tailwind-x/core";

export const unknown = tx.style({ $notAVariant: { color: "text-red-500" } });
```

| Code | Cause | Fix |
| --- | --- | --- |
| TX1101 | A `$` key that is not a variant of the project. | Use a listed `$` key, or `tx.condition("…")`. |
| TX1202 | A class the project's Tailwind does not know. | The fix names the nearest class. |
| TX1203 | A class written under the wrong key. | The fix names its key. |
| TX1205 | A `group`/`peer` marker under a variant. | Put it at the root of the style. |
| TX1214 | A class that compiles and that no generated type lists (a warning). | Write it as `tx.css.raw("…")`. |

More: [Variants](../styling.md#variants), and why a class is or is not in your CSS: `tx check --explain <class>` ([integrations guide](../integrations.md#cli)).
