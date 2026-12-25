# Ship a design system as a package

Use this when components and tokens live in a library that applications install.

## Example: the library

```ts file=src/tokens.ts
import { tx } from "@tailwind-x/core";

export const uiTokens = tx.defineTokens({
  color: { brand: tx.token(), brandForeground: tx.token() },
});

export const uiTheme = tx.createTheme(uiTokens, {
  color: { brand: ["#2255aa", "#88aaff"], brandForeground: ["#ffffff", "#0b0d12"] },
});
```

```tsx file=src/Button.tsx
import { tx } from "@tailwind-x/core";
import { uiTokens } from "./tokens.js";

export const buttonXstyle = tx.defineStyleContract("@acme/ui/Button.xstyle", {
  keys: ["backgroundColor", "color"],
});

const styles = tx.create({
  button: {
    display: "inline-flex",
    padding: "px-4",
    backgroundColor: uiTokens.color.brand,
    color: uiTokens.color.brandForeground,
  },
});

export function Button(props: { label: string; xstyle?: tx.Infer<typeof buttonXstyle> }) {
  return <button {...tx.props(styles.button, props.xstyle)}>{props.label}</button>;
}
```

Name the target in the library's config:

```ts file=tx.config.ts
import { defineConfig } from "@tailwind-x/core/config";

export default defineConfig({
  entries: {
    app: {
      css: "./src/styles.css",
      include: ["./src/**/*.{ts,tsx}"],
      output: "./dist/app.css",
    },
  },
  package: { linked: "dist/tx" },
});
```

Package it from the library's root (`tx package --watch` packages again on every change):

```bash run=tx
tx package
```

The package needs a `name` and a `version` (in `package.json`, or `--name`/`--version`), or `tx package` fails with TX1601. Its `package.json` also names the linked index (`"txManifest": "dist/tx/app.txm"`), a `main` that resolves, `@tailwind-x/runtime` in `dependencies` when a module keeps dynamic styles (TX1906 otherwise), and its own `.d.ts` files: see [Publish a library](../../getting-started.md#publish-a-library).

## Example: an application that links it

```ts
// tx.config.ts in the application
import { defineConfig } from "@tailwind-x/core/config";

export default defineConfig({
  entries: {
    app: {
      css: "./src/styles.css",
      include: ["./src/**/*.{ts,tsx}"],
      output: "./dist/app.css",
    },
  },
  packages: ["@acme/ui"],
  trust: { packageAllowlist: ["@acme/ui"] },
});
```

```tsx
// src/App.tsx in the application
import { Button, buttonXstyle } from "@acme/ui";

const danger = buttonXstyle.style({ backgroundColor: "bg-red-600" });

export const Delete = () => <Button label="Delete" xstyle={danger} />;
```

## The rule to remember

**The application compiles the library's styles with its own Tailwind, and ships only the components it imports.**

- A linked package ships its handles, tokens and themes as data, not CSS. The application's Tailwind builds the CSS, so the library's classes and the application's merge under one rule.
- The CSS follows imports: a consumer that renders only `Button` ships only `Button`'s CSS.
- The library's contract is checked in the application's build: `buttonXstyle.style({ padding: "p-8" })` fails there with TX1301.
- A consumer with its own root theme keeps it; the library's tokens follow its modes. `tx.packageTokens("@acme/ui", "uiTokens")` names the library's tokens to override them.

## Common failures

| Code | Cause | Fix |
| --- | --- | --- |
| TX1601 | `tx package` without a package name or version. | Set them in `package.json`, or pass `--name`/`--version`. |
| TX1602 | A library class the application's Tailwind does not compile (a custom variant or theme key it lacks). | Define it in the application's CSS entry. |
| TX1607 | A library token collides with an application token. | Rename one of them. |
| TX1610 | A configured package that no source imports. | Import a name from it, or remove it from `packages`. |
| TX0004 | A `@source` or `include` outside the project root. | Link the code as a package instead. |

More: [Linked package themes](../tokens-and-themes.md#linked-package-themes) and [Publish a library](../../getting-started.md#publish-a-library).
