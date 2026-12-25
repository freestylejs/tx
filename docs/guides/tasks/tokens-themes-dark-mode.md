# Design tokens, themes and dark mode

Use tokens when your design values (colors, spacing) are named once and used everywhere, and switch between light and dark.

## Example

```ts file=src/design.ts
import { tx } from "@tailwind-x/core";

export const tokens = tx.defineTokens({
  color: {
    surface: tx.token(),
    foreground: tx.token(),
    accent: tx.token(),
  },
  spacing: { gutter: tx.token() },
});

export const appTheme = tx.createTheme(
  tokens,
  {
    color: {
      surface: ["#ffffff", "#0b0d12"],
      foreground: ["#111318", "#e6e8ee"],
      accent: "oklch(0.62 0.21 260)",
    },
    spacing: { gutter: "1.5rem" },
  },
  { defaultMode: "system" },
);
```

```tsx file=src/Page.tsx
import { tx } from "@tailwind-x/core";
import { appTheme, tokens } from "./design.js";

const styles = tx.create({
  page: {
    backgroundColor: tokens.color.surface,
    color: tokens.color.foreground,
    padding: tokens.spacing.gutter,
  },
  link: { color: tokens.color.accent, $dark: { textDecorationLine: "underline" } },
});

export function Page() {
  return (
    <main {...appTheme.attrs("dark")} {...tx.props(styles.page)}>
      <a {...tx.props(styles.link)} href="/">Home</a>
    </main>
  );
}
```

## Example: let the user choose the mode

A Vite app does not render `<html>`, so the switch sets the attribute on `document.documentElement` and stores the choice:

```tsx file=src/ModeSwitch.tsx
import { useEffect, useState } from "react";
import { appTheme } from "./design.js";

type Mode = "light" | "dark" | "system";

// `system` is the default mode in design.ts.
function storedMode(): Mode {
  try {
    const value = localStorage.getItem("tx-mode");
    return value === "light" || value === "dark" ? value : "system";
  } catch {
    return "system";
  }
}

export function ModeSwitch() {
  const [mode, setMode] = useState<Mode>(storedMode);

  // Applies the stored mode on load and every choice after it.
  useEffect(() => {
    for (const [name, value] of Object.entries(appTheme.attrs(mode)))
      document.documentElement.setAttribute(name, value);
  }, [mode]);

  function choose(next: Mode) {
    try {
      localStorage.setItem("tx-mode", next);
    } catch {
      // Storage is unavailable: the mode still applies to this page.
    }
    setMode(next);
  }

  return (
    <div role="group" aria-label="Color mode">
      {(["light", "dark", "system"] as const).map((value) => (
        <button key={value} aria-pressed={mode === value} onClick={() => choose(value)}>
          {value}
        </button>
      ))}
    </div>
  );
}
```

On a reload the switch applies the stored mode when it mounts, so the page paints the default mode first and then the stored one. To paint the stored mode from the first frame, put this script in the `<head>` of `index.html`. Vite adds the stylesheet itself, and the script runs before it. It reads the same `tx-mode` key and does nothing when storage is unavailable.

```html
<head>
  <meta charset="UTF-8" />
  <script>{let m=null;try{m=localStorage.getItem("tx-mode")}catch{m=null}if(m==="light"||m==="dark"||m==="system")document.documentElement.setAttribute("data-tx-mode",m)}</script>
  <title>App</title>
</head>
```

In a server-rendered app, render the attribute instead: `<html {...appTheme.attrs(mode)}>`.

## Example: change a token for one part of the page

A scoped override gives some tokens another value inside one element. The brand section below has its own `accent`; the rest of the page keeps `appTheme`'s.

```ts file=src/brand.ts
import { tx } from "@tailwind-x/core";
import { appTheme } from "./design.js";

export const brandTheme = tx.createThemeOverride(appTheme, {
  color: { accent: ["oklch(0.55 0.24 12)", "oklch(0.7 0.2 12)"] },
});
```

```tsx file=src/Promo.tsx
import { tx } from "@tailwind-x/core";
import { tokens } from "./design.js";
import { brandTheme } from "./brand.js";

const styles = tx.create({
  promo: { color: tokens.color.accent, padding: tokens.spacing.gutter },
});

export function Promo() {
  return (
    <aside {...brandTheme.attrs()} {...tx.props(styles.promo)}>
      Offer
    </aside>
  );
}
```

- The first argument of `tx.createThemeOverride` is the theme that `tx.createTheme` returned (`appTheme`), not the tokens (`tokens`). The second lists only the tokens that change, each a shared value or `[light, dark]`.
- `brandTheme.attrs()` returns `{ "data-tx-theme-override": id }`. Spread it on the element that starts the scope. Every `accent` inside that element, itself included, takes the override's value.
- An override follows the mode rule: it takes the mode of its element. Its two values above are the light and the dark one.
- To pick a mode on the same element, spread both: `{...brandTheme.attrs()} {...appTheme.attrs("dark")}`.

## The rule to remember

**An element's mode is the nearest `data-tx-mode` on it or an ancestor; with none, the theme's `defaultMode`.**

- `tx.defineTokens` names the values; `tx.createTheme` gives every one of them a value, a shared one or exactly `[light, dark]`. A side of `[light, dark]` is one value of the token's kind (a string, a number such as a font weight `[500, 700]`, `tx.css.shadow([...])` or `{ family: [...] }`); a structured text value (`{ size, lineHeight }`) is shared by both modes.
- A token in a style is not a class: `backgroundColor: tokens.color.surface` compiles to `bg-surface`.
- The root theme needs no attribute: its default values are on `:root`, so a static page paints themed before JavaScript runs.
- `appTheme.attrs(mode)` returns `{ "data-tx-mode": mode }`. Set it on `<html>` to switch the page, or on a section to make an island.
- `tx.createThemeOverride(appTheme, {...})` changes some tokens for one element and what it contains; `brandTheme.attrs()` marks that element.
- With tokens, TX owns `dark:` (`$dark`): it follows the mode, not a class. A `@custom-variant dark` in your CSS warns TX1268.
- Without tokens, `$dark` is Tailwind's own `dark:` variant.

## Common failures

A theme must give every token a value (TX1252):

```ts file=src/design.ts project=missing expect=TX1252
import { tx } from "@tailwind-x/core";

export const tokens = tx.defineTokens({
  color: { surface: tx.token(), foreground: tx.token() },
});

export const appTheme = tx.createTheme(tokens, {
  color: { surface: ["#ffffff", "#0b0d12"] },
});
```

| Code | Cause | Fix |
| --- | --- | --- |
| TX1252 | A token without a value in the theme. | Add it; the fix names the path. |
| TX1253 | A key in the theme that the tokens do not define. | The fix names the nearest token. |
| TX1260 | Tokens with no root theme. | Add one complete `tx.createTheme`. |
| TX1004 | A token path in a style that does not exist. | The message names the nearest path. |
| TX1268 | A `@custom-variant dark` in the CSS entry of a themed entry. | Switch modes with `attrs()`. |

More: [Tokens and themes](../tokens-and-themes.md).
