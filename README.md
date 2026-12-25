# Tailwind-X

[![npm](https://img.shields.io/npm/v/@tailwind-x/core)](https://www.npmjs.com/package/@tailwind-x/core)
[![Release](https://github.com/freestylejs/tx/actions/workflows/release.yml/badge.svg?branch=main)](https://github.com/freestylejs/tx/actions/workflows/release.yml)
[![License](https://img.shields.io/npm/l/@tailwind-x/core)](LICENSE)

English | [한국어](README.ko.md)

Write Tailwind classes in typed TypeScript styles. Tailwind-X compiles them with your own Tailwind installation at build time, so production ships plain CSS and static styles add no JavaScript.

## Install

### Requirements

- Node.js `^22.18.0`, `^24.11.0` or `>=26.0.0`, on Linux, macOS or Windows.
- Tailwind CSS 4.x and `@tailwindcss/oxide` 4.x, installed in your project.
- One build host that compiles your modules: Vite 8, webpack 5, or Next.js 16 in webpack mode. The PostCSS 8 plugin and
  `tx build` produce the CSS (and types) only.
- TypeScript 5.0 or later to type-check against the generated types.

```bash
pnpm add -D @tailwind-x/core tailwindcss @tailwindcss/oxide vite
pnpm add @tailwind-x/runtime
npx tx init
npx tx prepare
```

`tx init` writes `tx.config.ts` (with `output: "./tx-build/styles.css"`, the file `tx build` writes; left out, `output` is `dist/<entry id>.css`) and a `src/styles.css` that imports Tailwind, adds `/.tx/` and the CSS output to `.gitignore`, adds `.tx/env.d.ts` to the `include` of the tsconfig that owns your sources (`tsconfig.app.json`, else `tsconfig.json`), and prints the next steps. `tx prepare` writes the types your editor and `tsc` read under `.tx/`; do not commit or edit it. Dev, build and `tx check` regenerate it.

If `tsc` reports a type named `__tx_types_missing__run_tx_prepare__` (for example `__tx_types_missing__run_tx_prepare__StyleNode<ProjectSchema, ProjectEntry>`), the generated types are missing: run `npx tx prepare`. Supported: Tailwind CSS 4.x (checked by its capabilities when the build loads it), Vite 8, webpack 5, Next.js 16 (webpack), PostCSS 8 and ESLint 9 or later; `tx doctor` checks your installed versions.

## Your first style

```tsx file=src/Button.tsx
import { tx } from "@tailwind-x/core";

const styles = tx.create({
  button: {
    padding: "p-4",
    borderRadius: "rounded-lg",
    $hover: { backgroundColor: "bg-blue-600" },
  },
});

export const Button = () => <button {...tx.props(styles.button)}>Save</button>;
```

Style values are Tailwind utilities from **your** installation: `padding: "p-4"`, `backgroundColor: "bg-red-500"`, or arbitrary values such as `padding: "p-[1rem]"`. A plain CSS value such as `"1rem"` is rejected (`TX1201`). Configure Vite next; Vite compiles the modules that call `tx`.

```ts
// vite.config.ts
import tx from "@tailwind-x/core/vite";
import { defineConfig } from "vite";

export default defineConfig({ plugins: [tx()] });
```

Import the stylesheet once from your application entry (`import "./styles.css";`), then run `npx vite` while you work and `npx vite build` for production. Set `"type": "module"` in `package.json`; Vite 8 compiles JSX itself, so React needs no plugin to build ([details](docs/getting-started.md#set-up-vite)). Other hosts are in [`docs/guides/integrations.md`](docs/guides/integrations.md).

## Next

- [Task guides](docs/guides/tasks/) answer "how do I…" one job at a time, starting with [composition](docs/guides/tasks/composition.md) and [tokens, themes and dark mode](docs/guides/tasks/tokens-themes-dark-mode.md).
- [`docs/reference/keys.md`](docs/reference/keys.md) says which key a class goes under and which `@theme` namespace feeds it.
- [`docs/reference/diagnostics.md`](docs/reference/diagnostics.md) explains every TX code and its fix.
- [`docs/getting-started.md`](docs/getting-started.md) is the longer walkthrough: tokens, themes, multiple entries and packaging.

## How it works

You write styles with `tx.*` in TypeScript. At build time Tailwind-X reads them, checks every class against the Tailwind installed in your project, and lets that Tailwind generate the CSS. A style whose result is known at build time becomes a plain class string. Only a choice made at run time (a recipe variant, a style passed by a caller, a variable) keeps a small import from `@tailwind-x/runtime`.

- **Your Tailwind is the source of truth.** Tailwind-X holds no list of classes, variants or theme values, so your `@theme`, `@utility` and plugins work and are typed.
- **Mistakes fail the build.** An unknown class, a class under the wrong key or a missing token is an error with its location and its fix.
- **Last write wins.** Merging follows one rule, class by class, the same at build time and at run time.
- **No styling engine in the browser.** The runtime never parses Tailwind or generates CSS, and a module with only static styles imports nothing.
- **Libraries can ship styles.** `tx package` publishes a design system that other apps link and re-theme, or import as plain CSS and JavaScript.

Install `tailwindcss` and `@tailwindcss/oxide` yourself: Tailwind-X uses the ones in your project. It replaces Tailwind's own build integration, so do not add `@tailwindcss/vite` or `@tailwindcss/postcss` for the same stylesheet.

## Authoring

```ts file=src/design.ts
import { tx } from "@tailwind-x/core";

export const tokens = tx.defineTokens({
  color: {
    surface: tx.token(),
    foreground: tx.token(),
    accent: tx.token(),
  },
  radius: {
    panel: tx.token(),
  },
});

export const appTheme = tx.createTheme(
  tokens,
  {
    color: {
      surface: ["#ffffff", "#111318"],
      foreground: ["#111318", "#f7f8fa"],
      accent: ["#315efb", "#8aa4ff"],
    },
    radius: { panel: "0.75rem" },
  },
  { defaultMode: "system" },
);

export const styles = tx.create({
  root: {
    backgroundColor: tokens.color.surface,
    color: tokens.color.foreground,
    borderRadius: tokens.radius.panel,
    $hover: { backgroundColor: tokens.color.accent },
  },
});
```

A fully static call such as `tx.props(styles.root)` becomes a plain object during compilation.

## Integration

Public subpaths include:

- `@tailwind-x/core/config`
- `@tailwind-x/core/vite`
- `@tailwind-x/core/postcss`
- `@tailwind-x/core/webpack`
- `@tailwind-x/core/next`
- `@tailwind-x/core/eslint`
- `@tailwind-x/core/entries/<id>`

Editors and custom hosts can use `@tailwind-x/core/session` ([session reference](docs/reference/session.md)), which is experimental: a minor release may change it.

## Examples

Three runnable apps in [`examples/`](examples/) use only the published packages, `@tailwind-x/core` and `@tailwind-x/runtime`:

- [`examples/design-system`](examples/design-system): a component library with tokens, a theme, recipes, slot recipes and Style Contracts, packaged with `tx package` (linked and precompiled) and declarations.
- [`examples/dashboard`](examples/dashboard): "Northwind Billing", a production-shaped app that links the design system and re-themes it.
- [`examples/react`](examples/react): a live showcase with an app entry and an admin entry, a scenario catalogue and a live-reload lab.

Each README maps its features to files and says how to run it.

The repository also has a [playground](app/playground): edit a small project in the browser and see the CSS, JavaScript, types and diagnostics Tailwind-X produces, on any Tailwind 4 release. Run it with `pnpm playground`.

## Documentation

The [documentation index](docs/README.md) lists every guide and reference page, among them the [public API](docs/reference/public-api.md), the [configuration](docs/reference/configuration.md), the [command line](docs/reference/cli.md) and the [diagnostics](docs/reference/diagnostics.md).

## Contributing

[`CONTRIBUTING.md`](CONTRIBUTING.md) covers setup, checks and changesets, and the [architecture](docs/contributing/architecture.md) explains how the compiler works. Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md). Report vulnerabilities privately, as [`SECURITY.md`](SECURITY.md) says.

## License

MIT
