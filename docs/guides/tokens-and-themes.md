# Tokens and themes

Tokens and themes are optional. An entry that defines no Token Contract builds from its CSS entry alone: TX projects no theme, and `dark:` is Tailwind's own variant, the preferred color scheme or the `@custom-variant dark` the CSS entry defines. The rest of this guide applies once an entry defines a contract.

## Token Contracts define shape, not values

`tx.defineTokens()` accepts only Tailwind theme namespace groups exposed by the active adapter capability registry and `tx.token()` leaves. It owns token identity, path, value category, and metadata. It must not contain concrete CSS values.

```ts
export const tokens = tx.defineTokens({
  color: {
    palette: {
      brand: {
        500: tx.token(),
      },
    },
    accent: tx.token(),
  },
  spacing: {
    controlX: tx.token(),
  },
  breakpoint: {
    // `md` replaces Tailwind's own `--breakpoint-md`, which must be declared.
    md: tx.token({ override: "tailwind-default" }),
  },
});
```

Names are normalized for Tailwind variables. Distinct source keys that normalize to the same name, such as `controlX` and `control-x`, are rejected.

## Complete Theme Families and one root selector

`tx.createTheme()` implements every leaf of one Token Contract. Runtime namespaces accept a shared scalar or exactly `[light, dark]`; tuple position is fixed. Build-static and resource namespaces reject mode pairs.

```ts
export const appTheme = tx.createTheme(tokens, {
  color: {
    palette: { brand: { 500: "oklch(0.62 0.21 260)" } },
    accent: ["oklch(0.55 0.22 260)", "oklch(0.72 0.16 260)"],
  },
  spacing: {
    controlX: "1rem",
  },
  breakpoint: {
    md: "48rem",
  },
});
```

Missing leaves, extra keys, invalid tuple lengths, incorrect value categories, multiple root families, duplicate complete families for one Token Contract, cross-entry family identity, and build-static mode dependencies fail before Tailwind state resolution. Projection revalidates exact contract-leaf assignment completeness and uniqueness, token identity, slot shape, assignment/dependency digests, and derived Theme Family identity before emitting CSS. It also re-derives token references and their light/dark/shared slots from the actual assignment values and requires exact agreement with the stored dependency metadata; the metadata cannot independently authorize a graph. Each projected Token Contract owns exactly one complete Theme Family. A project may contain complete non-root families for distinct Token Contracts, but exactly one family owns the entry's root selector, default mode, and Tailwind `dark:` condition. A contract without a root family fails (TX1260). A missing leaf (TX1252) and an unknown key (TX1253) are reported at the `tx.createTheme` call or the offending key, with the fix: `Add color.foreground to the theme.` or `Did you mean radius.panel?`. An unknown token path in a style (TX1004) suggests the nearest path the same way.

## Derived tokens

The builder form exposes compiler-owned token references rather than runtime values.

```ts
export const appTheme = tx.createTheme(tokens, (t) => ({
  color: {
    palette: { brand: { 500: "oklch(0.62 0.21 260)" } },
    accent: t.color.palette.brand[500],
  },
  spacing: { controlX: "1rem" },
  breakpoint: { md: "48rem" },
}));
```

`tx.css.cssValue` supports closed compiler-owned expressions. Dependencies are re-derived from the actual token-reference values and validated as two effective DAGs: one for light and one for dark. Missing references, dependency metadata that disagrees with the values, and a cycle within either effective mode are errors, while a light-only edge and a dark-only reverse edge are valid because neither rendered mode cycles. Mode-slot edges remain part of the dependency digest; deterministic token presentation order uses only constraints common to both effective modes. A scalar expression that references a mode-dependent backing variable remains mode-aware without running a token graph in the browser.

## Native Tailwind theme primitives

The builder exposes one canonical native lookup form: `t.native.<namespace>("<name>")`. It lowers to a reference to a default variable found in your installed Tailwind's own theme. Keyed or member lookup is not supported.

```ts
export const appTheme = tx.createTheme(tokens, (t) => ({
  color: {
    muted: [t.native.color("zinc-200"), t.native.color("zinc-800")],
  },
}));
```

- Keying: names are unprefixed canonical primitive names (`red-500`) that map directly onto the certified default variables (`--color-red-500`). Only the callable form is supported; dynamic arguments are rejected. Project tokens (`t.color.surface`) and native primitives (`t.native.color("red-500")`) share the same tree shape but remain separate authority domains.
- Eligibility and exclusions: only runtime-exposed namespaces with certified default variables appear on the generated native surface. `animate`, `breakpoint`, and `container` have no property at all — accessing them is an authoring-time TypeScript error — and the compiler still rejects them on non-typechecked paths with `TX1267`. Unknown or stale primitive names fail closed with `TX1266`.
- Emission: a native reference projects as a `var()` reference to a private, entry-scoped alias of the consumer's installed default, independent of the mutable public theme variable. Its transitive custom-property dependencies use the same private aliases. Text entries also mirror their certified line-height, letter-spacing and font-weight companions. An unavailable or uncertifiable default or dependency is a located `TX1266` diagnostic.
- Constraints: native primitives are external constants. They create no Token Contract dependency edges, they cannot be expressed through object-form values or `tx.css.cssValue` templates, and linked packages carry the namespace/name reference. The consumer resolves it against its own Tailwind defaults; a missing name is `TX1266`, and an ineligible namespace is `TX1267`.

## Structured values

Structured helpers avoid ambiguity between namespace values and the outer `[light, dark]` tuple.

```ts
const values = {
  font: {
    sans: { family: ["Inter", "ui-sans-serif", "system-ui"] },
  },
  shadow: {
    panel: tx.css.shadow([
      "0 1px 3px rgb(0 0 0 / 0.08)",
      "0 1px 2px rgb(0 0 0 / 0.04)",
    ]),
  },
  ease: {
    emphasized: tx.css.cubicBezier(0.2, 0, 0, 1),
  },
};
```

Animation resources pair one static shorthand identity with compiler-owned keyframes through `tx.css.animation()`.

## Generated projection

For runtime-capable leaves, TX generates stable backing variables plus the Tailwind `@theme inline` bridge. The root Theme Family's `defaultMode` values and `color-scheme` are written on `:root` in one rule with the default mode's own selector, `:root, [data-tx-mode="<defaultMode>"]` (with a `prefers-color-scheme: dark` branch when the default is `system`), followed by one rule for each other mode, from `[data-tx-mode="light"]`, `[data-tx-mode="dark"]` and `[data-tx-mode="system"]` (the last with its `prefers-color-scheme: dark` branch). No selector carries a theme ID. Assignments from complete non-root families for distinct Token Contracts are projected into those same rules; they do not receive selectors of their own. A second complete family for an already-owned contract is rejected instead of overwriting the first family's assignments. Theme Overrides are likewise checked as non-empty, unique subsets of the exact root contract, with their assignment digest and derived override ID verified before any backing variable is emitted. Breakpoints and containers are projected as direct build-static `@theme` values. The generated dark condition also drives Tailwind's `dark:` variant, preventing token mode and structural dark styles from diverging.

Text tokens have a single companion schema covering every family and override assignment. Each effective mode sets all of that token's companion slots, including resetting a companion to its CSS initial value when absent. An override that assigns a token replaces its complete value and companion set; tokens that the override does not assign inherit unchanged.

User CSS must not define a Tailwind theme variable already owned by the TX token graph. Intentional replacement of a Tailwind default requires `tx.token({ override: "tailwind-default" })`; it does not authorize a second user-CSS owner.

## Theme application

The root theme needs no attribute. Its CSS writes the `defaultMode` values and `color-scheme` on `:root`, so a static page paints themed before any JavaScript runs, and `dark:` utilities follow the default too. An attribute only chooses another mode:

```tsx
<html {...appTheme.attrs("dark")}>
```

`attrs(mode)` returns `{ "data-tx-mode": mode }` and nothing else; `attrs()` uses the theme's `defaultMode`. An invalid mode throws TX1261.

**The mode rule.** An element's mode is the value of the nearest `data-tx-mode` attribute on it or an ancestor. With none, it is the root theme's `defaultMode`. Tokens follow this rule at any nesting depth: a `<section data-tx-mode="light">` inside a dark page is light, and everything inside it is light.

**Nesting limit.** `dark:` utilities (and `$dark`) are exact for a mode element inside another mode element, one island level, including `<html data-tx-mode="dark">` with a light section inside. For three mode elements on one ancestor chain whose modes alternate (dark inside light inside dark), tokens stay exact but `dark:` is unspecified: exact nearest-ancestor matching needs CSS `@scope`, which is newer than Tailwind 4's browser floor.

A client-side mode switch stores the choice and sets the attribute on `<html>`:

```ts
import { appTheme } from "./design.theme.js";

export function setThemeMode(mode: "light" | "dark" | "system") {
  localStorage.setItem("tx-mode", mode);
  for (const [name, value] of Object.entries(appTheme.attrs(mode)))
    document.documentElement.setAttribute(name, value);
}
```

A generated binding for a non-root family validates that family's entry, projection, and dark-condition identity, then returns `{ "data-tx-mode" }` with the root family's default mode, because the root's rules are the ones emitted in CSS. It does not calculate values or generate CSS.

A scoped change to some tokens uses `tx.createThemeOverride()`. Its first argument is the Theme Family that `tx.createTheme` returned (`appTheme` above), not the tokens. Its second lists only the tokens that change. An element takes the override with `{...brandTheme.attrs()}`, which returns `{ "data-tx-theme-override": id }`. The override follows the mode rule: it takes the mode of its element. For example:

```ts
export const brandTheme = tx.createThemeOverride(appTheme, {
  color: { accent: ["oklch(0.55 0.24 12)", "oklch(0.7 0.2 12)"] },
});
```

A complete example, with the component that uses it, is in the [task guide](tasks/tokens-themes-dark-mode.md#example-change-a-token-for-one-part-of-the-page).

**Two roots on one page.** Two entries' stylesheets on one page, or a TX application next to a precompiled TX library it does not link, each write their own entry-scoped backing variables on `:root`, so their tokens do not collide; the page's `color-scheme` is the later stylesheet's.

### Stored mode before first paint

To apply a user's stored choice before the first frame, put this snippet in the document `<head>`, before the stylesheets. It reads the mode the switch above stores and does nothing when storage is unavailable:

```html
<script>{let m=null;try{m=localStorage.getItem("tx-mode")}catch{m=null}if(m==="light"||m==="dark"||m==="system")document.documentElement.setAttribute("data-tx-mode",m)}</script>
```

## Linked package themes

A library packaged with `tx package` (its linked target, `package.linked`) ships its Token Contracts and Theme Families. A consumer that selects the package projects them into its own entry, so the library's components and the consumer's own code can use the library's tokens (`bg-brand`), and generated types include them.

- A consumer with its own root theme keeps it; the library's values follow the consumer's modes.
- A consumer without a root theme adopts the library's root, so the library's own `uiTheme.attrs("system")` selects the consumer's CSS. Two libraries offering a root to such a consumer fail with TX1608.
- `tx.packageTokens("@acme/ui", "uiTokens")` names a library contract. `tx.createTheme(tx.packageTokens(...), values)` replaces the library's family for that contract; `tx.createThemeOverride(tx.packageTokens(...), values)` overrides part of it, also under an application root.
- A library token whose Tailwind variable collides with a consumer token fails with TX1607.

```ts
export const brand = tx.createThemeOverride(
    tx.packageTokens("@acme/ui", "uiTokens"),
    { color: { brand: ["#0055ff", "#88aaff"] } }
)
```

## Theme responsibility boundaries

- Brand/theme identity is a named complete or overridden token set owned by the upper Design System.
- Mode is TX's `light | dark | system` selection, where `system` is a strategy that selects between the same light/dark Theme Family values.
- Component density is a recipe/scale preset at the upper layer, not a universal token axis.
- High contrast is a palette/accessibility policy or environment condition, not a third mode value.

TX does not add generic brand, density, or contrast axes to its kernel.
