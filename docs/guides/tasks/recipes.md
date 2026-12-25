# Components with variants

Use a recipe when a component has named variants (`tone`, `size`) and their combinations; use a slot recipe when it styles several parts (`root`, `title`) together.

## Example

```tsx file=src/Button.tsx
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
  },
  defaultVariants: { tone: "primary", size: "sm" },
  compoundVariants: [
    { when: { tone: "quiet", size: "lg" }, use: tx.style({ fontWeight: "font-semibold" }) },
  ],
});

export type ButtonVariants = tx.Infer<typeof button>;

export function Button(props: ButtonVariants & { xstyle?: TxStyleHandle }) {
  const { xstyle, ...choice } = props;
  return <button {...tx.props(button(choice), xstyle)} />;
}
```

A slot recipe gives each part its own style, and a caller overrides one part by name:

```tsx file=src/Card.tsx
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

## Example: a recipe that uses tokens

A token goes where a class would: as the value of a key in `tx.style`. The recipe resolves in the same order, so a token in `tone` and a token in `size` follow the rule below like any two classes.

```ts file=src/design.ts project=tokens
import { tx } from "@tailwind-x/core";

export const tokens = tx.defineTokens({
  color: {
    surface: tx.token(),
    foreground: tx.token(),
    accent: tx.token(),
    onAccent: tx.token(),
  },
  spacing: { tight: tx.token(), roomy: tx.token() },
});

export const appTheme = tx.createTheme(tokens, {
  color: {
    surface: ["#ffffff", "#0b0d12"],
    foreground: ["#111318", "#e6e8ee"],
    accent: ["oklch(0.55 0.22 260)", "oklch(0.72 0.16 260)"],
    onAccent: ["#ffffff", "#0b0d12"],
  },
  spacing: { tight: "0.25rem", roomy: "0.75rem" },
});
```

```tsx file=src/Tag.tsx project=tokens
import { tx, type TxStyleHandle } from "@tailwind-x/core";
import { tokens } from "./design.js";

const tag = tx.recipe({
  base: tx.style({ display: "inline-flex", borderRadius: "rounded-md" }),
  variants: {
    tone: {
      accent: tx.style({
        backgroundColor: tokens.color.accent,
        color: tokens.color.onAccent,
        $hover: { opacity: "opacity-90" },
      }),
      plain: tx.style({
        backgroundColor: tokens.color.surface,
        color: tokens.color.foreground,
      }),
    },
    size: {
      sm: tx.style({ padding: tokens.spacing.tight }),
      lg: tx.style({ padding: tokens.spacing.roomy }),
    },
  },
  defaultVariants: { tone: "plain", size: "sm" },
});

export type TagVariants = tx.Infer<typeof tag>;

export function Tag(props: TagVariants & { xstyle?: TxStyleHandle }) {
  const { xstyle, ...choice } = props;
  return <span {...tx.props(tag(choice), xstyle)} />;
}
```

The recipe holds no color or size values. Change them in the theme, or give one part of the page another value with a [scoped override](tokens-themes-dark-mode.md#example-change-a-token-for-one-part-of-the-page): every `Tag` inside it follows.

## The rule to remember

**A recipe resolves base, then each variant axis in order, then compound variants, then the caller; each step replaces an earlier key whole.**

- The `size` choice's `padding` replaces the base's `padding`; a caller's `xstyle` replaces both.
- Every `base`, choice and compound `use` is a style: a declared handle or an inline `tx.style({...})`. Only the empty choice `{}` may be bare.
- Inline `tx.style` calls need the recipe to be a `const` initializer: `const button = tx.recipe({...})`.
- `tx.Infer<typeof button>` types the choices: `size: "xl"` is a type error.
- A recipe selection with static choices folds to a literal at build time.
- A slot recipe's choice may style some slots and leave the others out (`calm: {}` styles none). The second argument, the callers' styles by slot, is optional: `card({ tone })` works.

## Common failures

A plain object is not a style (TX1006): wrap it in `tx.style(...)`.

```ts file=src/Plain.ts project=plain expect=TX1006
import { tx } from "@tailwind-x/core";

export const tag = tx.recipe({
  base: tx.style({ display: "inline-flex" }),
  variants: { tone: { warn: { color: "text-amber-700" } } },
});
```

| Code | Cause | Fix |
| --- | --- | --- |
| TX1006 | A plain object as `base`, a choice or `use`; or a recipe inside another object with inline styles. | Wrap it in `tx.style({...})`; declare the recipe as its own `const`. |
| TX1003 | An inline Style Contract `style` call in a recipe. | Declare it as a module-scope `const` first. |

More: [Recipes and slots](../styling.md#recipes-and-slots).
