# Integrations and generated output

Every integration runs the same build session: it compiles your styles with the Tailwind installed in your project and publishes a complete result or none. Do not add Tailwind's own integration (`@tailwindcss/vite`, `@tailwindcss/postcss`) for the same CSS entry. Tools that need the session itself use the experimental [session API](../reference/session.md).

## Vite

```ts
import tx from "@tailwind-x/core/vite";

export default {
  plugins: [tx()],
};
```

The Vite plugin compiles the modules that call `tx` to plain values, with a runtime import only where a style is dynamic, and serves the CSS of the last successful build.

Vite serves the complete committed CSS at each configured CSS entry’s canonical file identity, for both ordinary imports and direct stylesheet links (`?direct`). The entry may use a non-module stylesheet filename recognized by Vite (including `.css` and `.pcss`); unsupported filenames and CSS Modules filenames such as `.module.css` and `.module.pcss` are configuration errors (TX0001). Other CSS Modules remain under Vite’s native processing. Native Vite CSS processing and emission follow TX delivery, so the shipped CSS contains no unresolved Tailwind control import. Other query spellings (`?raw`, `?url`, `?inline`) remain Vite’s own requests. Pure CSS changes update the virtual CSS module through native invalidation; changes that also alter the imported module graph use Vite's native full-reload event. Manual HMR payloads are not part of the integration. The plugin adds the session's watch plan to Vite's watcher, with HMR on or off, so a planned file outside the Vite root is watched too: a workspace-linked library's index (`<entry>.txm`, also before the library's first `tx package` writes it), a config or an `@import`ed stylesheet outside the root. A library packaged with `tx package` (or `tx package --watch`) while the dev server runs reaches the served CSS with no restart, its first package included. Use `@tailwind-x/core/session` for advanced host integration ([session reference](../reference/session.md)).

### Independent live tools

The live Vite plugin accepts either a config-file path or config data, using the session’s usual config validation. A tool that runs alongside an app can serve its own source graph with separate generated types and no shared knowledge-store access:

```ts
import tx from "@tailwind-x/core/vite";

export default {
  plugins: [tx({
    config: {
      entries: {
        app: {
          css: "./bench/styles.css",
          include: ["./bench/**/*.ts"],
        },
      },
      typegen: { output: ".bench-tx" },
    },
    cacheMode: "bypass",
  })],
};
```

This is a normal live host: committed CSS and residuals update through Vite’s watch and HMR. The tool owns its generated output directory. For catalogue discovery and merge facts on an existing committed entry, use `session.catalogue(entryId)` and `session.candidates(entryId, { kinds: ['facts'], candidates })` from [`@tailwind-x/core/session`](../reference/session.md#f-candidate-and-catalogue-queries); they do not commit or change live host state.

### Preview hosts (Frames)

A tool that previews an unsaved edit (a visual editor, for instance) proposes it on its own build session and serves the settled `proposed` result from a separate Vite server, a Frame:

```ts
import { createServer } from "vite";
import { tailwindXFrame } from "@tailwind-x/core/vite";

const proposal = await session.propose(batch); // batch files by absolute path
if (proposal.kind === "proposed") {
  const frame = await createServer({
    root,
    configFile: appViteConfig,  // the app's own config, with its tx() plugins
    cacheDir: throwawayDirectory,
    server: { port: 0 },
    ...tailwindXFrame({ proposal, batch }),
  });
}
```

Under the `tailwindXFrame` key the app's own TX plugins drop out before any of their hooks run, so no app session starts. The Frame serves the proposal's CSS and transforms, the batch's bytes for every file in the batch, and runs no watch or HMR. Replace the server for each new proposal, and use the same TX version as the app. A `TX0001` from a module outside the batch means a file moved on disk after the proposal: the Frame is outdated. The rules and limits are in the [session reference](../reference/session.md#14-vite-live-and-frames) §14.

## PostCSS

```js
// postcss.config.js
import { defineConfig } from "@tailwind-x/core/config";

export default {
  plugins: {
    "@tailwind-x/core/postcss": {
      config: defineConfig({ entries: { app: { css: "./src/styles.css", include: ["./src/**/*.{ts,tsx}"] } } }),
      entryId: "app",
    },
  },
};
```

The PostCSS entry is a host adapter around the same resolved-state/compiler flow. It produces the CSS only: the modules that call `tx` must be compiled by a bundler host (Vite, webpack or Next.js), or they throw `TX1003` at run time. `config` (a normalized object or config-file path) and `entryId` are required. `sourceFiles`, `root`, and `onBuild` are optional host overrides. Do not also configure an independent Tailwind PostCSS plugin for that entry.

The PostCSS adapter is one-shot: it calls the same one-shot Session build with the current root as the CSS override, replaces the parsed root only after a successful snapshot, and emits `TxWatchPlan.files` and `TxWatchPlan.contexts` as `dependency` and `dir-dependency` messages. A failed compile preserves both the prior root and the prior generated set.

The PostCSS adapter replaces only the root it is configured on. It never sees the stylesheets your JavaScript imports, so it does not replace a linked library's precompiled CSS the way the Vite, webpack and Next.js hosts do (see [Publish a library](../getting-started.md#publish-a-library)). The entry already compiles the library classes your imports reach, and the precompiled `foundation.css` and module CSS bring them again, with the library's preflight: they ship twice. To ship them once, build the application with the Vite, webpack or Next.js host.

## Webpack

```ts
import TailwindXWebpackPlugin from "@tailwind-x/core/webpack";

export default {
  plugins: [
    new TailwindXWebpackPlugin({
      config: "./tx.config.ts",
    }),
  ],
};
```

The Next.js integration composes this Webpack path rather than implementing a separate compiler.

Webpack requires the application to import each configured CSS entry explicitly:

```ts
import "./app.css";
```

The plugin installs a JS/TS pre-loader for committed source transforms and a configured-CSS pre-loader that replaces the original control source with the committed complete CSS. The configured CSS identity selects the latter even for a filename such as `.pcss`; configure the remaining Webpack CSS loader chain to handle that filename. The session's watch plan wakes Webpack for source, stylesheet, configuration and resolver-input changes. The committed residual's edits, runtime imports and resolved project imports, and each entry's committed CSS, are native Webpack value dependencies of the modules TX serves. Under watch, a changed producer, CSS candidate or alias resolution rebuilds the affected cached modules; unrelated modules retain their native cache entries. `fold: 'live'` and `fold: 'literal'` give the same residual. The remaining host CSS chain (`css-loader`, `style-loader`, or extraction) owns module emission and browser application; TX never injects a virtual entry. Production CSS assets are emitted through `processAssets` with the exact configured output names.

## Next.js

```ts
// next.config.ts
import withTailwindX from "@tailwind-x/core/next";
import txConfig from "./tx.config";

export default withTailwindX({}, { config: txConfig });
```

The entry's `include` patterns in `tx.config.ts` decide which modules TX compiles, as with every host. `sourceFiles` is an optional host override: when given for an entry, its files replace that entry's `include` patterns, so list every module that uses tailwind-x.

Theme attributes and `tx.props()` are safe in server components because pure resolution does not access the DOM or a global mutable stylesheet registry.

Next.js composes the Webpack bridge and supports `next dev --webpack` and `next build --webpack`. Next 16 selects Turbopack by default; when Turbopack is selected, `withTailwindX()` throws `TX1811` before returning a config, naming Turbopack and the `--webpack` flag. The configured CSS entry remains an explicit application import.

## CLI

```bash
tx version
tx init
tx prepare
tx build
tx check
tx check --watch
tx check --entry app --format json
tx explain TX1209
tx doctor
tx inspect 'project:src/Button.tsx#styles.root'
tx inspect-token color.surface
tx inspect-theme appTheme --mode dark
tx package
tx package --entry app --name example-ui --version 1.0.0
tx package --watch
```

First-contact mistakes are `TX` diagnostics that name their fix:

- a missing config file (`tx init`, or `--config <file>`);
- a missing CSS entry (the `css` option of the entry);
- an unknown `--entry` (`tx check`, `build`, `prepare` and the rest), with the known entries and the nearest one;
- an unknown handle for `tx inspect`, which exits 1;
- a CSS parse error (`TX1402`), with the file and line when Tailwind reports them (4.2 and later) and otherwise the stylesheet to check.

`tx check` and `tx build` report every mistake of every entry in one run, listed by file, then line and column: each field, key and atom of a style, each style of a sheet, each declaration and call of a module, each module and each entry. What depends on a mistake is not checked, so no mistake is reported twice or as a follow-on error: a style field whose value failed, such as an unknown token path, is left out of its style or condition, and a condition left with no field is left out whole; a declaration that failed is left out of its module; a module that imports a failed module is not compiled. One kind of mistake stops a run before any style is compiled: a mistake in a module that calls `tx.defineTokens`, `tx.packageTokens`, `tx.createTheme` or `tx.createThemeOverride`, or in a module it imports, since every style depends on the entry's tokens and themes.

### Output formats

`--format pretty|line|json` applies to `check`, `build`, `prepare`, `package`, `doctor` and the inspection commands; `explain` accepts it too. The default is `pretty` in a terminal and `line` when the output goes to a pipe or a file; `TX_FORMAT=json` sets it for tools that cannot change a command line, and the flag wins over it.

- `line` prints one line per diagnostic in the form editors and compilers parse, `src/Button.tsx:4:13: error TX1209: paddng is not an authoring key`, followed by a `fix` line when there is a fix, then `tx: ok` or `tx: 2 errors, 0 warnings`.
- A CSS error (`TX1402`) is located in the stylesheet Tailwind was reading, the entry or a file it imports, at the line your Tailwind names; an import, plugin or config file that does not load is located at the statement that brings it in; of several plugins, the one that fails is located, even when what it needs comes from another stylesheet. Tailwind before 4.2 names no line: the location is the file, and the fix says so.
- For `check`, `build`, `prepare` and `package`, `json` prints one document that validates against `@tailwind-x/core/diagnostics.schema.json`: every entry with its status, candidate count and projection mode, and every diagnostic with its code, location, fix and `explain` command. Doctor and inspection commands print their own command-specific JSON documents. Paths are project-relative.

The exit code is 0 without errors (warnings do not fail a run), 1 with an error, and 2 for a command line tx refuses, such as an unknown flag.

`tx explain <code>` prints what a code means, its usual causes, how to fix it and an example; `tx explain` lists every code. The same text is in the [diagnostics reference](../reference/diagnostics.md).

### Checking on every change

`tx check --watch` keeps one build session open and checks again whenever a source, a CSS entry or the config changes. Each cycle prints the project's whole current state, not what changed: every diagnostic it has now, or `ok`. A config change builds a successor session, switching only after a successful commit. A rejected attempt keeps the last-good output and watches the inputs needed to repair it, including missing stylesheet imports. Relative and absolute include globs use the same discovery and watch membership. Ctrl-C ends it. A module the config imports (not the config itself) is not watched; restart after editing one. Each cycle prints in the line layout, or as one JSON document per cycle with `--format json`; `--format pretty` keeps the line layout, since a cycle is a record to read top to bottom, not a live view.

`tx package --watch` runs the same loop for a library: its first cycle is `tx package`, and each change after it is built and packaged again for every target the config's `package` names, the bytes a fresh `tx package` writes. It also watches `package.json`: each cycle reads the package name and version again and repeats the out-dir checks. Each cycle prints, in the line layout, a `packaged <entry>: <digest> -> <path>` line per packaged entry and target, then `tx: cycle <n>: ok`. A cycle whose build fails prints its actual diagnostics and retains the last published CSS, types and package outputs. CSS and types are published together, just as in a one-shot build. A cycle whose packaging fails (TX1601, TX1905, TX1906) has already published the entries' CSS output and `.tx/` types, as a one-shot `tx package` does, and leaves every package out-dir as it was. With `--format json` it prints one document per cycle.

### Checking some entries

`--entry <id>` is repeatable on `check`, `build`, `prepare` and `package`. Only the named entries are prepared, typed, analyzed and compiled; another entry's generated files and outputs are left exactly as they are. The project types (`.tx/env.d.ts`) keep referencing every entry that has been prepared; an entry that never was is noted (`entry admin is not prepared; run tx prepare`) and left out until it is.

`tx check` regenerates the types under `.tx/` (`env.d.ts` and `types/`) as `tx prepare` does, so a fresh clone is typed after one check, and writes no build output and no cache. A `tx.config.ts` is loaded without writing a file: TX transpiles it in memory and a module loader hook serves the result for the config's own URL, so its imports resolve as they would from the file. `tx build` and `tx package` rewrite only the files whose bytes change; an unchanged file keeps its inode and mtime.

### Why is (or isn't) my class in the CSS?

`tx check --explain <class>` runs the check, then answers for each entry whether the class is in its CSS and why. It writes nothing more than the check does, and `--explain` can be repeated. When the check has errors there is nothing to answer: the line and pretty formats print `tx: note: explain skipped: entry app has errors` after the errors, and `--format json` carries `explainSkipped` (`{ "reason": "errors", "entries": ["app"] }`) in place of `explain`.

```text
$ tx check --explain p-4 --explain bgg-blue-500 --format line
tx: note: explain p-4 in app: emitted (raw-class, superset)
src/app/App.tsx:4:42: note: p-4 raw-class
tx: note: explain bgg-blue-500 in app: not emitted (not-a-class; nearest bg-blue-500)
tx: ok
```

| Reason | Meaning |
| --- | --- |
| `tx-style` (emitted) | A TX style produces it; the origin is the style's place (`package:<name>` for a linked package). |
| `raw-class` (emitted) | A reachable module's scanned bytes contain it (Tailwind's full scan), or a file `include` admits that TX does not compile. |
| `source-directive` (emitted) | A file a CSS `@source` names, or `@source inline()` (Tailwind 4.1 and later). |
| `css-entry` (emitted) | The CSS entry or the entry's `cssCandidates`. |
| `not-a-class` | Tailwind's parser does not accept it; `nearest` names the closest class. |
| `unavailable` | It parses, but this entry's Tailwind emits nothing for it (a theme key it does not define); `nearest` names the closest class. |
| `other-entry` | Another entry's CSS has it; `otherEntries` names them. |
| `not-found` | Nothing in the entry mentions it. |

Raw scanning is Tailwind's full scan: a class written anywhere in a scanned file — a `className`/`class` attribute, a variable, a template literal, a comment, a sample string — is `raw-class`. A class string assembled only at run time is not in the source and cannot be seen by any scanner, as in plain Tailwind. Files outside the entry's `include` globs are scanned when a CSS `@source` names them (`source-directive`).

Every answer is for the admitted superset (`hostScope: "superset"`): the CLI has no bundle, and a production `vite build` or webpack build ships the same set. A module no bundle imports still counts, here and in production. With `--format json`, the report carries an `explain` array in the same schema.

An `include` pattern that matches no file is the warning `TX0010` (`include <pattern> of entry <id> matches no file`) from `tx check` and `tx build`; in the `pretty` format it is printed to stderr before the entry's progress view, so it stays visible in a terminal.

Every command and flag is in the [CLI reference](../reference/cli.md) and `tx --help`. A config-backed command resolves its project environment from the config file directory even when the CLI process starts elsewhere; `tx doctor` reports the Tailwind and scanner capabilities selected from that same root.

## Generated project environment

The default generated root is `.tx/` (`typegen.output`), and every generated file is under it. The public authoring contract is `.tx/env.d.ts`, which a tsconfig includes, and the declaration modules under `.tx/types/` that it references. Reusable knowledge and catalogue records live in `node_modules/.cache/tailwind-x/`, created on demand; there is no cache configuration option. TX compiles the theme projection in memory. Neither directory is a runtime import surface. `tx build` writes application CSS, records the files it published in a private file under the generated root, and removes those that no entry writes any more, while they still hold the bytes it wrote and nothing is built from them ([Former outputs](../reference/configuration.md#entry-fields)). Linked and precompiled library artifacts are produced only by `tx package`, into the out-dirs the config's `package` names. Package output, signing-key, managed-output, and cache paths are canonicalized against the project root; symlink or lexical escapes fail closed with `TX0004` before any external file is written.

Generated files are compiler artifacts:

- do not hand-edit generated declarations or store records;
- build tools on the experimental `@tailwind-x/core/session`, rather than on private store paths;
- do not use generated hashes or descriptors as public API arguments;
- ignore `.tx/` (`/.tx/` in `.gitignore`); the knowledge store is already inside `node_modules/`;
- publish a library through the out-dirs `package` names ([library reference](../reference/packages.md)).

The CLI replaces its output files together: when a write fails, every previous file is restored and the command reports the failure.

## Failure semantics

A failed build publishes nothing: the last good CSS, modules and types stay in place, and the next valid change builds on them. The diagnostic names the file and the fix ([diagnostics](../reference/diagnostics.md)).

## SSR and hydration

Serve server and client code from the same build, so that they agree on theme attributes, class names and variables. In system mode, CSS media queries choose light or dark, so the server does not guess the operating system's setting.

## Known limitations

- **Vite worker sub-builds:** raw class strings inside `new Worker(new URL(...))`, `SharedWorker`, and `?worker` modules ship in the production superset. TX authoring (`tx.create` / `@tailwind-x/core/entries/*`) inside a worker sub-build is not supported; the build fails if a worker imports `@tailwind-x/core`.
- **A package ships the classes its modules use.** An entry's `cssCandidates` and `@source inline()` classes apply to the application that builds that CSS entry: `tx package` (precompiled and linked) does not ship them, and warns once per entry with `TX1908`, naming those no module of the package uses. Write such a class in a module of the package (a class string or a tx style). A rule the library's CSS entry writes in `@layer utilities` does ship, in the precompiled `foundation.css`, which a module's CSS follows; a module utility that Tailwind orders before it would win over it instead of losing, so `tx package` (its precompiled target) fails with `TX1905`, naming the module, its utility and the rule. Write the rule as an `@utility` and use its class in the module that needs it.
- **Production CSS:** every host ships the CSS of all classes in the entry's sources, including a module that no bundle imports.
- **Generated state:** generated declarations and the knowledge store are disposable. A corrupt regular store record is discarded and derived again; a non-regular entry is refused with `TX0004`.
