# Getting started

## Install

Install the compiler and the Tailwind packages as development dependencies, and the small runtime as a dependency:

```bash
pnpm add -D @tailwind-x/core tailwindcss @tailwindcss/oxide
pnpm add @tailwind-x/runtime
```

`@tailwind-x/core` is build tooling (the compiler, CLI and bundler integrations): the transformed application imports none of it. `@tailwind-x/runtime` is the only TX code that ships, and only modules with dynamic styles import it.

Tailwind-X uses the `tailwindcss` and `@tailwindcss/oxide` installed in your project, and never a copy of its own. When either is missing or lacks something TX needs, the build stops with a diagnostic that says what to install; `npx tx doctor` checks your setup.

## Initialize

```bash
npx tx init
```

In a terminal, `tx init` asks three questions (the CSS input path, the source include pattern and the CSS output path). Otherwise it takes the defaults. It writes or changes:

- `tx.config.ts`, with `css: "./src/styles.css"`, `include: ["./src/**/*.{ts,tsx}"]` and `output: "./tx-build/styles.css"`. It fails with `TX0001` when `tx.config.ts` already exists.
- The CSS entry, `src/styles.css`, containing `@import "tailwindcss";`. A stylesheet that parses and has no active Tailwind import in its resolved stylesheet graph gets the line added at the top. Existing full imports and split theme/utilities imports are left byte-identical, including imports through other stylesheets and their choice to omit or include Preflight. If the entry is partial or its imports cannot be determined, init leaves its bytes untouched and advises verifying the imports manually. In a Next.js app it reuses `globals.css`.
- `.gitignore`: it adds `/.tx/` and the CSS output (`tx-build/`, or the output file when you chose another place).
- The tsconfig that owns your sources: it adds `.tx/env.d.ts` to its `include` (see [Prepare authoring types](#prepare-authoring-types)).
- In a package with `"private": true` and no existing postinstall, `scripts.postinstall` becomes `tx prepare || echo tailwind-x types not prepared, run tx prepare`. Other packages receive advice; their scripts stay as written.

It installs nothing and writes no Vite, webpack or Next configuration; it prints those steps. It also attempts preparation. If preparation fails, init keeps the scaffold, prints the error and the command to recover, and exits 0. It never edits build or typecheck scripts; it advises when they run TypeScript before preparation.

## Configure

```ts file=tx.config.ts
// tx.config.ts
import { defineConfig } from "@tailwind-x/core/config";

export default defineConfig({
  entries: {
    app: {
      css: "./src/styles.css",
      include: ["./src/**/*.{ts,tsx}"],
      output: "./tx-build/styles.css",
    },
  },
});
```

This is the file `tx init` writes. `output` is the file `tx build` writes. Left out, it is `dist/<entry id>.css`, so `dist/app.css` for the default entry. `tx init` chooses `./tx-build/styles.css` instead, because a bundler owns and empties `dist`. The Vite plugin serves the CSS itself and writes no file at `output`.

The CLI reads `tx.config.ts` from the working directory; for another file, pass `--config <file>` (the bundler plugins take a `config` option). Tokens and themes are optional; see [Add tokens and a theme](#add-tokens-and-a-theme).

## Create the Tailwind CSS entry

```css file=src/styles.css
/* src/styles.css */
@import "tailwindcss";
```

TX compiles the modules your `include` patterns name; Tailwind's automatic source detection does not run for this entry, so `@import "tailwindcss"` and `@import "tailwindcss" source(none)` behave the same. In those modules TX ships the raw classes its scanner finds: the same scan as Tailwind's, over each file in full, with only TX's own style expressions blanked. A class counts wherever its text is: a `className` or `class` attribute, a variable, a template literal, a comment, a sample string ([raw Tailwind](guides/tasks/conditions-and-raw-tailwind.md#raw-tailwind-beside-tx)). Classes in files the entry's `include` patterns do not match, such as a Vite `index.html`, or written only at run time, need an explicit `@source` (the file's path, or `@source inline(...)` on Tailwind 4.1 and later for a class no file contains):

```html file=index.html project=raw-source
<main class="underline">Hello</main>
```

```css file=src/styles.css project=raw-source css=underline
/* src/styles.css */
@import "tailwindcss";
@source "../index.html";
```

TX compiles this entry, together with any Theme Projection the project defines, by calling the project-resolved Tailwind `compile().build()` as the sole semantic CSS generator. The source scanner is the project's own Oxide, resolved from the same project root and run in the user-code host. Requested semantic-preserving minification may transform the resulting bytes without introducing CSS semantics independently.

## Set up Vite

```ts
// vite.config.ts
import tx from "@tailwind-x/core/vite";
import { defineConfig } from "vite";

export default defineConfig({ plugins: [tx()] });
```

Import `./styles.css` once from your application entry, for example `import "./styles.css";` in `src/main.tsx`.

- **`"type": "module"`.** Set it in `package.json` (create-vite does). Without it Vite warns that `vite.config.ts` uses ESM syntax in a file loaded as CommonJS, and with `module: nodenext` TypeScript reads your `.ts` files as CommonJS, so `import` fails under `verbatimModuleSyntax` (TS1286). `tx.config.ts` loads as an ES module either way.
- **JSX.** Vite 8 compiles TypeScript and JSX itself, with Oxc, so a React app needs no plugin to build. tailwind-x rewrites the style calls and leaves the JSX to Vite. Vite follows the `jsx` option of your tsconfig: `"jsx": "react-jsx"` works, and `"jsx": "preserve"` fails the build with `Unexpected JSX expression`. Add `@vitejs/plugin-react` only for React Fast Refresh, after tx: `plugins: [tx(), react()]`.

## Prepare authoring types

```bash
npx tx prepare
```

Preparation writes only `.tx/`: the project's TypeScript entry point `.tx/env.d.ts` and the declarations under `.tx/types/`. What TX derives from your Tailwind is kept in its knowledge store, `node_modules/.cache/tailwind-x/`, not in `.tx/`. `.tx/` is disposable generated state. Do not commit it or edit it; `tx prepare`, and the usual dev, build and `tx check`, recreate it. Every generated declaration starts with `// Generated by tailwind-x. Do not edit. Regenerate with: tx prepare`.

> **First `tsc` error?** If it names `__tx_types_missing__run_tx_prepare__` or `__tx_types_missing__run_tx_prepare__StyleNode`, the generated types are missing. Run `npx tx prepare`; do not edit the style.

Your tsconfig must include `.tx/env.d.ts`, or `tsc` and your editor read `@tailwind-x/core` without your project's types. A wildcard such as `"**/*"` does not reach it, because TypeScript skips dot-directories, so name it:

```json
{
  "compilerOptions": {
    "module": "ESNext",
    "moduleResolution": "bundler",
    "jsx": "react-jsx",
    "types": ["vite/client"]
  },
  "include": ["src", ".tx/env.d.ts"]
}
```

`vite/client` declares the `import "./styles.css"` of a Vite app; without it, TypeScript 6 and later report `TS2882`
for that import (create-vite's React TypeScript starter sets the same `types` in its `tsconfig.app.json`).

`@tailwind-x/core/entries/<id>` and `@tailwind-x/core/config` are package subpaths, so `moduleResolution` must read package `exports`: `bundler`, `node16` or `nodenext`. `bundler` needs `module` set to `ESNext` (or `preserve`); alone it is TS5095. Set `jsx` for your framework. Under `nodenext`, relative imports need an extension, so write them with `.js`, as below.

`tx init` adds it to the tsconfig that owns your sources (`tsconfig.app.json`, else `tsconfig.json`) and adds `/.tx/` to `.gitignore`. When that tsconfig inherits its `include` through `extends`, `tx init` leaves it alone, since an `include` of its own would replace the inherited one, and prints the line to add to the config that declares it. When its `exclude` removes `.tx/` (`".tx"`, `"**/.*"`), an `include` line would change nothing, so `tx init` writes none and prints the `"files"` line to add, which `exclude` does not filter. With no tsconfig yet, it writes none and prints the line to add once you have one; a framework that generates its own (Next.js does on its first build) uses wildcards such as `**/*.ts`, which skip `.tx/`. Before the first `tx prepare`, a style is typed with the `__tx_types_missing__run_tx_prepare__` marker, so the first error in a fresh clone names the command, for example `'padding' does not exist in type '__tx_types_missing__run_tx_prepare__StyleNode<ProjectSchema, ProjectEntry>'`. If you set `typegen.output`, the file moves with it. When the tsconfig that owns your sources (`tsconfig.app.json`, else `tsconfig.json`, or a config it references) does not include it, `tx prepare` and `tx build` print `TX0009` with the exact line to add, and still succeed.

## Author styles

```ts file=src/panel.styles.ts
// src/panel.styles.ts
import { tx } from "@tailwind-x/core";

export const styles = tx.create({
  panel: {
    display: "flex",
    padding: "p-4",
    color: "text-gray-900",
    $dark: { color: "text-gray-100" },
    $hover: { opacity: "opacity-95" },
  },
});
```

Without tokens, `$dark` is Tailwind's own `dark:` variant: the preferred color scheme by default, or the `@custom-variant dark` your CSS entry defines.

## Apply styles

Relative imports end in `.js` (`./panel.styles.js` below), whatever the file is: `.ts` or `.tsx`. TypeScript maps the name to the source file, `nodenext` requires an extension, `bundler` accepts one, and Vite resolves it. Every example in these docs writes imports this way.

```tsx file=src/Panel.tsx
import { tx } from "@tailwind-x/core";
import { styles } from "./panel.styles.js";

export function Panel() {
  return <section {...tx.props(styles.panel)} />;
}
```

## Build

Build the application with its host: `vite build` with the Vite plugin, or webpack or Next.js with theirs. The host
compiles every module that calls `tx`: the compiler validates the complete program, invokes the user-installed
Tailwind compiler, and residualizes JavaScript. A static-only module has no `@tailwind-x/core` or `@tailwind-x/runtime`
production import. A module that reaches the browser uncompiled throws `TX1003` at its first compiler-only call: an output call
(`tx.props`, `tx.className`, `tx.compose`, a recipe's result) or a theme call (`tx.createTheme`,
`tx.createThemeOverride`, `tx.packageTokens`); style and token declarations such as `tx.create` and `tx.defineTokens`
return inert markers.

The CLI writes the CSS file and the types, not the modules:

```bash
npx tx build
```

Use it where a stylesheet is the output (a deploy step, a page whose modules a host compiles, CI); it does not make an
application runnable without a host plugin.

`tx build` writes the CSS and the `.tx/` types in one atomic commit. If any of it fails, the types included, the build exits 1 and every previous file keeps its bytes and mtime; build again once the cause is fixed.

## Add tokens and a theme

A Token Contract names the design values an entry exposes; a complete root Theme Family assigns every one of them. Both are optional. Once an entry defines a contract, it needs exactly one complete root Theme Family, and TX then owns the entry's `dark:` condition through the theme's modes. A `@custom-variant dark` in the entry's CSS is replaced and warns `TX1268` at its line; switch modes with `attrs()` (`data-tx-mode`) instead of a class.

```ts file=src/design.tokens.ts project=theme
// src/design.tokens.ts
import { tx } from "@tailwind-x/core";

export const tokens = tx.defineTokens({
  color: {
    surface: tx.token(),
    foreground: tx.token(),
  },
  radius: {
    panel: tx.token(),
  },
});
```

```ts file=src/design.theme.ts project=theme
// src/design.theme.ts
import { tx } from "@tailwind-x/core";
import { tokens } from "./design.tokens.js";

export const appTheme = tx.createTheme(
  tokens,
  {
    color: {
      surface: ["#ffffff", "#111318"],
      foreground: ["#111318", "#f7f8fa"],
    },
    radius: { panel: "0.75rem" },
  },
  { defaultMode: "system" },
);
```

Every Token Contract leaf must be implemented. Provider-certified runtime namespaces accept a shared scalar or exactly `[light, dark]`; build-static/resource namespaces follow their provider-derived value contract.

### Use tokens in styles

```ts file=src/panel.styles.ts project=theme
import { tx } from "@tailwind-x/core";
import { tokens } from "./design.tokens.js";

export const styles = tx.create({
  panel: {
    backgroundColor: tokens.color.surface,
    color: tokens.color.foreground,
    borderRadius: tokens.radius.panel,
    $hover: { opacity: "opacity-95" },
  },
});
```

### Apply the theme

```tsx file=src/App.tsx project=theme
import { tx } from "@tailwind-x/core";
import { appTheme } from "./design.theme.js";
import { styles } from "./panel.styles.js";

export function App() {
  return (
    <html {...appTheme.attrs("system")}>
      <body {...tx.props(styles.panel)} />
    </html>
  );
}
```

`system` is a CSS selection strategy for the same light/dark Theme Family. The server does not guess a user's OS preference.

The theme applies with no attribute at all: the root theme's `defaultMode` values and `color-scheme` are on `:root`, so a static page paints themed before JavaScript runs. `attrs(mode)` returns `{ "data-tx-mode": mode }` and nothing else, and an element's mode is the nearest `data-tx-mode` on it or an ancestor, else the `defaultMode`. To switch mode in the browser, store the choice and set the attribute it returns:

```ts file=src/mode.ts project=theme
import { appTheme } from "./design.theme.js";

export function setThemeMode(mode: "light" | "dark" | "system") {
  localStorage.setItem("tx-mode", mode);
  for (const [name, value] of Object.entries(appTheme.attrs(mode)))
    document.documentElement.setAttribute(name, value);
}
```

The [tokens and themes guide](guides/tokens-and-themes.md#stored-mode-before-first-paint) has the `<head>` snippet that applies the stored mode before the first frame.

When source discovery finds more than one complete candidate for the entry root Theme Family, name it in the configuration with `theme: "./src/design.theme.ts#appTheme"`.

## Multiple entries

A project with more than one entry (see the [configuration reference](reference/configuration.md)) types the root `@tailwind-x/core` import for the `defaultEntry` only. A module that belongs to another entry imports that entry's `tx` from `@tailwind-x/core/entries/<id>`, so its styles are typed against that entry's Tailwind theme. For example:

```ts file=tx.config.ts project=multiple
import { defineConfig } from "@tailwind-x/core/config";

export default defineConfig({
  defaultEntry: "app",
  entries: {
    app: { css: "./src/styles.css", include: ["./src/app/**/*.{ts,tsx}"] },
    admin: { css: "./src/admin/styles.css", include: ["./src/admin/**/*.{ts,tsx}"] },
  },
});
```

```ts file=src/app/index.ts project=multiple
export const app = "flex";
```

```css file=src/admin/styles.css project=multiple
@import "tailwindcss";
@theme { --color-admin: #7c3aed; }
```

```tsx file=src/admin/Banner.tsx project=multiple
// src/admin/Banner.tsx, in the `admin` entry (`admin.css` defines --color-admin)
import { tx } from "@tailwind-x/core/entries/admin";

export const styles = tx.create({
  banner: { backgroundColor: "bg-admin" },
});
```

Configured `include` patterns determine compilation membership. An explicit `@tailwind-x/core/entries/admin` facade belongs to admin and is not compiled by another entry; a facade-free module that takes TX values from it is foreign there too. The root `@tailwind-x/core` import does not reassign compilation membership: inside admin sources it compiles against admin, while its authoring types still describe `defaultEntry`. Import the matching entry facade so the compiler and editor use the same theme. Run `tx prepare` so the generated declarations cover every entry. In types, the default entry is written `ProjectEntry` (`TxStyleHandle` without an argument is a handle of it) and another entry by its name (`TxStyleHandle<"admin">`); a handle of one entry never composes with another's.

## Publish a library

The library's config names the targets `tx package` writes, each an out-dir in the project:

```ts
export default defineConfig({
  entries: {
    app: {
      css: "./src/styles.css",
      include: ["./src/**/*.{ts,tsx}"],
    },
  },
  package: { linked: "dist/tx", precompiled: "dist/precompiled" },
})
```

```bash
tx package          # both targets, from one build
tx package --watch  # again on every change, until Ctrl-C
```

- **Linked** (`package.linked`): a routing index, independently hashed module shards, and semantic sidecars for consumer Tailwind compilation.
- **Precompiled** (`package.precompiled`): foundation CSS, residualized module JavaScript, optional module CSS, and a routing-only digest index. It does not emit a generated runtime entry or aggregate build manifest into production.

`tx package` writes every configured target from one revision in one output transaction, each linked index last: the index holds every shard's digest, so an application that links the library reads one consistent package. Without `package` it fails with TX0001 naming the field.

**While you develop the library**, run `tx package --watch` beside the application's dev server: each edit to a library source or its theme rewrites the targets (the bytes a fresh `tx package` writes), the application's host sees the new index and rebuilds its CSS, with no restart. Each cycle reads `package.json` again, so a version change is picked up. Run `tsc -w` for the declarations beside it; TX does not run `tsc`. The [example design system](../examples/design-system/README.md) does both in its `dev` script.

The library's `package.json` makes both outputs consumable:

```json
{
  "name": "@acme/ui",
  "version": "1.0.0",
  "type": "module",
  "files": ["dist"],
  "main": "dist/precompiled/.tx-source/app/src/index.jsx",
  "txManifest": "dist/tx/app.txm",
  "dependencies": { "@tailwind-x/runtime": "^1.0.0" }
}
```

- **`txManifest`** names the linked index. The linked target writes one index per entry, `<entry>.txm`. Without `txManifest`, the index is looked up at `tx/package.txm`, `dist/tx/package.txm`, `package.txm` or `dist/package.txm`.
- **`main`** (or `exports`) must resolve, because consumers resolve the package by name. The precompiled module paths are listed in `dist/precompiled/tx-build.json`; a TSX source keeps its `.jsx` extension (`index.jsx` above), a TS source becomes `.js`.
- **Types.** `tx package` does not emit `.d.ts` files. Emit declarations with the library's own `tsc --emitDeclarationOnly` and point `types` at them. They name the schema and the entry as `@tailwind-x/core`'s `ProjectSchema` and `ProjectEntry`, never the library's `.tx` files or entry name, so a consumer reads them against its own prepared project. A library's Style Contract accepts a style of any of the consumer's entries.
- **Tree-shaking.** Every value the compiler emits at module scope (handles, recipes, slot recipes, themes) is free of side effects, so a consumer's bundler drops the components it does not import.
- **Dependencies.** The library lists `@tailwind-x/core` as a development dependency; consumers then download no compiler.
- **`@tailwind-x/runtime`** is required when a precompiled module keeps residual runtime imports (dynamic styles). Otherwise `tx package` fails with `TX1906`. A fully static library has no TX runtime dependency.
- **`xstyle` is open by default.** A component whose prop is an open `TxStyleHandle` packages normally. To let callers change only some style keys, declare the prop with `tx.defineStyleContract(name, { keys })` and type it `tx.Infer<typeof contract>`; callers build values with `contract.style({...})`, and anything outside the keys fails in their build (TX1301). A contract value styles the element itself, under any condition (see [Style Contracts](guides/styling.md#style-contracts)). Exported recipes, slot recipes, `tx.create` sheets and contracts are packaged as they are.
- **`files`** must include the `.tx-source` directory inside the precompiled output.
- **The out dir.** `tx package` owns the subtrees it writes for each entry it packages: `.tx-source/<entry>/` for the precompiled target, and `<entry>.modules/` and `<entry>.sidecars/` for the linked one. Each run replaces their contents, so the output of a removed or renamed module is gone and no clean step is needed. Every other file in a target's out dir is left alone, and a failed run leaves every out dir as it was. An entry removed from the config is not packaged, so its subtrees stay; delete them yourself.
- **Precompiled modules import their own CSS** and keep `.jsx` for TSX sources. Bundle or transpile them in the library's own build when consumers cannot compile JSX.

A TX application links the package by name. Its own Tailwind compiles the package's styles:

```ts
export default defineConfig({
  // ...
  packages: ["@acme/ui"],
  trust: { packageAllowlist: ["@acme/ui"] },
})
```

`packages` names the library and `trust.packageAllowlist` allow-lists it; without the allowlist the build fails with `TX1606`. The application ships only the library CSS that the components it imports use, the library's lazily loaded ones included (see the [configuration reference](reference/configuration.md#packages-and-packagespolicy)). If your code reaches the library only through another package, the build warns with `TX1610`; add `import "@acme/ui"` to a source to ship the whole library.

The application imports the same modules through `main`, and their CSS imports are replaced: it compiles every class the modules use with its own Tailwind and its own theme, and drops the CSS `tx package` generated for them (preflight, theme variables, utilities and TX theme rules). It keeps the CSS the library wrote, from `foundation.authored.css`: `@font-face`, the library's own rules and imported stylesheets, with the library's theme values. Vite and webpack (so Next) do this; a plain PostCSS setup keeps loading the library's precompiled CSS. What this means for the library:

- **Its classes must compile in the application.** A class built on something only the library's CSS defines (a plain `@theme` value, an `@utility`, a `@custom-variant`, a JavaScript `@plugin`) fails the application's build with `TX1602`, naming the package, module and class; the application defines the same in its CSS. The library and the application use the same Tailwind `prefix()`, or none: the library's JavaScript applies its classes with the prefix it was built with, so an application with another prefix fails with `TX1602`, naming the package, module and class. TX tokens travel with the package.
- **Theme variables in authored CSS.** A `var(--name)` of a theme variable gets the library's value as its fallback, so it resolves in the application. A `var(--name, fallback)` the library wrote keeps its own fallback: an application that does not define `--name` shows that fallback.
- **Authored CSS does not read TX token variables.** `var(--color-brand)` for a TX token fails `tx package` (its precompiled target) with `TX1601`: an application that links the package re-themes its tokens. Style themed elements with `tx`.
- **Every entry of one bundle, or none.** A Vite or webpack build that bundles several entries replaces the package's precompiled CSS once for all of them, so it links the package in every entry it bundles or in none (`TX1602` otherwise), including entries that do not import it. An entry built on its own can link it alone.
- **One release.** The precompiled and linked outputs come from the same version (`TX1602` otherwise).

An application without TX imports the precompiled modules instead; each module brings its CSS, after the foundation. The precompiled foundation is whatever the library's CSS entry imports, so a library entry of `@import "tailwindcss"` ships Tailwind's preflight reset to every consumer. Prefer an entry without it, and leave the reset to the application:

```css
/* the library's CSS entry: Tailwind without preflight */
@layer theme, base, components, utilities;
@import "tailwindcss/theme.css" layer(theme);
@import "tailwindcss/utilities.css" layer(utilities);
```

A package ships the classes its modules use. The entry's `cssCandidates` and `@source inline()` classes apply to the application that builds that CSS entry, so `tx package` leaves them out and warns with `TX1908`; write such a class in a module of the package (a class string or a tx style). Write a hand-written utility as an `@utility` whose class a module uses rather than a rule in `@layer utilities`: such a rule is in the foundation, and one that Tailwind orders after a module's utility fails `tx package` (its precompiled target) with `TX1905` (see [known limitations](guides/integrations.md#known-limitations)).
