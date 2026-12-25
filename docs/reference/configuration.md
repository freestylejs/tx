# Configuration reference

Import `defineConfig` from `@tailwind-x/core/config`. The normalized result has one `defaultEntry`, an entry map, and shared compiler controls. Configuration describes inputs and policy; the compiler's own guarantees are not configurable.

## Entries

Every configuration declares its entries under `entries`. A single-entry project typically names its entry `app`:

```ts
import { defineConfig } from "@tailwind-x/core/config";

export default defineConfig({
  entries: {
    app: {
      css: "./src/styles.css",
      include: ["./src/**/*.{js,jsx,ts,tsx}"],
      exclude: ["./src/**/*.test.{ts,tsx}"],
      output: "./tx-build/styles.css",
      theme: "./src/design.theme.ts#appTheme",
    },
  },
});
```

When `defaultEntry` is omitted, it defaults to the single entry ID (or `app` when present). When `output` is left out it is `dist/<entry id>.css`, so `dist/app.css` for an `app` entry. `tx init` writes `output: "./tx-build/styles.css"` instead, because a bundler owns and empties `dist`. `tx build` writes the file; the Vite plugin serves the CSS itself and writes none.

## Multiple entries

```ts
export default defineConfig({
  defaultEntry: "app",
  entries: {
    app: {
      css: "./src/app.css",
      include: ["./src/app/**/*.{ts,tsx}"],
      output: "./dist/app.css",
    },
    admin: {
      css: "./src/admin.css",
      include: ["./src/admin/**/*.{ts,tsx}"],
      output: "./dist/admin.css",
      theme: "./src/admin/theme.ts#adminTheme",
    },
  },
});
```

Entry IDs are one safe generated-facade segment using ASCII letters, digits, `_`, `.`, or `-`; empty, `.`/`..`, path separators, and control characters fail closed.

## Entry fields

| Field | Contract |
|---|---|
| `css` | User Tailwind CSS entry. |
| `include` | Finite source patterns owned by the entry. |
| `exclude` | Patterns removed from the finite source graph. |
| `output` | Application CSS output path, written by `tx build`. Default `dist/<entry id>.css`. |
| `theme` | Optional `module#export` locator of the entry's root Theme Family: the module relative to the project root, one of the entry's sources, and the export a `tx.createTheme()` of it. The entry's other complete families are then not root, whatever their `root` option. A locator that names no Theme Family of the entry is `TX0001` at this key. |
| `packages` | Linked TX package index specifiers for this entry. |
| `cssCandidates` | Explicit complete candidates at the CSS boundary, shipped as written. They apply to the application that builds the entry; `tx package` does not ship them (`TX1908`). |
| `tailwindAutoSource` | Opt-in expansion of provider-resolved Tailwind source patterns. |

The root `@tailwind-x/core` import is typed to `defaultEntry`; a file of any other entry imports `tx` from `@tailwind-x/core/entries/<id>` so its editor types match the CSS it compiles against (see [Multiple entries](../getting-started.md#multiple-entries)). The root import does not select a compilation entry: configured source patterns do. An explicit entry facade belongs to that entry and is not compiled by another. A module without an explicit owner is foreign when its project imports reach another entry's TX values; a module that reads such a value across entries reports `TX1006`.

An entry's CSS `@source` adds every file it matches. A discovered file with another explicit owner, or one named only by another entry's configured source patterns, is scanned as raw text and is not compiled here. The current entry's own configured source membership takes precedence over that pattern fallback. Files matched by `include` or `@source` stay inside the project root (`TX0004`); consume another monorepo package by building it with `tx package` and linking it in `packages` and `trust.packageAllowlist`.

**Former outputs.** When an edit of the config file changes an entry's `output` or removes an entry, the CSS file the config wrote before is removed by the next successful `tx build` of every entry (or `buildProjectOnce` over a config file), in the same output transaction as the new outputs; `tx package` removes it once its packages are published. The directories it leaves empty go too. TX removes only a file that still holds the bytes it wrote there, inside the project root, outside any `node_modules` and reached through no symbolic link. A file that changed since, a file TX did not write (one whose bytes were there already when the config first published it, unless another config's record says TX wrote them: an output moved from one config to another stays TX's) and a file in a `node_modules` (no record can name what loads it there) stay. So does a file still in use: one this build reads (an entry stylesheet that imports it, or a module that imports it for a bundler: `import "../out/app.css"`, also with a query such as `?inline`, as a `.pcss` file, or from the project root as Vite reads `"/out/app.css"`; what such a stylesheet `@import`s in turn, through every stylesheet down, by its path, beside it, as a Sass partial or from a registry package; and what a page or component the entry scans, or a page at the project root such as Vite's `index.html`, links with `<link rel="stylesheet">`, imports in its `<style>` or names as its `<style src>`, in `.html`, `.vue`, `.svelte` and `.astro` files; Less's `@import (css)` options are read too), and one that another config of the repository publishes or loads, as a stylesheet, as a plugin's or config's file, as a module's import or as a stylesheet a module imports for a bundler, for any output it still publishes and any entry a bundler serves from it. The first build that finds it unused removes it. While a module, or a stylesheet or page a bundler reads for it, of any config of the repository or workspace has an import whose file only its bundler's config decides, which TX does not read, no former output is removed. TX trusts an import to name its file when it is relative, a Node builtin, or a package installed from a registry (a workspace package linked into a `node_modules` is not: a bundler's alias often points its name at its source), or when it leads to a module rather than a stylesheet; an import of a package also loads every stylesheet its manifest can lead it to that is there, whichever conditions a bundler sets (`exports` under every condition, `main`, `module`, `style`, `browser`), so a workspace package whose `browser` export is an output keeps it; any other import can lead wherever the bundler is told to: one from the project root (`"/assets/tokens.css"`, which Vite reads from its `root`), one TX finds no file for (a `resolve.alias` such as `"@styles/tokens.css?inline"` or `"@theme"`, a virtual module), a stylesheet found through TypeScript's `paths`, which a bundler's alias can contradict, and, in a stylesheet or a page, an `@import` or a `<link>` from the project root or one TX finds no file for (`@import "@styles/tokens.css"`). Such an import can load any output. It counts until the config that recorded it builds again, which keeps it only while its module's (or stylesheet's, or page's) text still holds the specifier (a commented-out import still counts; one moved to another module is recorded there): once it goes, in every build that recorded it, the next build removes what is unused. TX knows those other configs inside the project's Git repository (a submodule belongs to the one above it) or its workspace (`pnpm-workspace.yaml`, `workspaces` in `package.json`, Lerna, Rush, Nx, Turborepo), whichever is wider, and in the directories above (a generated root up to four directories below a project there), generated roots inside a `node_modules` included (in a directory of no installed package, such as `node_modules/.cache/tx`: an install replaces a package's directory, so no generated root belongs in one); in a project that is in neither (an export of one package), it removes nothing. A build or package run that fails, a run of some entries (`--entry`), `tx check`, `tx prepare` and the bundler plugins remove nothing. What a config published and loaded is recorded in a private file under its generated root, one per config file; a record still counts when its config file is renamed or deleted, until its generated root is, so what that project loads stays; builds of the configs of one repository or workspace publish one after the other (each holds `tailwind-x-publication.lock` while it publishes, in each of the repository's `.git` directory, the workspace's `node_modules/.cache/tailwind-x` when it has a `node_modules`, and its top directory, where the build can make one, and the same places of every other repository or workspace that holds a file it loads, so a project above, below or beside waits for a removal there; it removes former outputs only while it holds the first of its own places, so a read-only `.git` or cache, or a checkout mounted read-only, fails no build and removes nothing; a build that holds none of its own places, as in a project in neither, also holds its config's record's lock, so two builds of one config meet; `tx check` takes no lock), each with the records the last one wrote, and a build that loaded a file another publication removed meanwhile fails with `TX1402` (the next build runs without the file); without that record (a fresh clone, a deleted `.tx/`, a generated root moved elsewhere, which starts a new one) nothing is removed, and what that config loads is not known until its next build. A development session records it whatever its `cacheMode`; a config given as an object has a record too, so its files stay, but removes nothing. A config that computes `output` from the environment keeps every set it writes while its file is unchanged; the first build after an edit removes the sets it does not write, and their own builds write them again.

Every key is checked: an unknown or misplaced key, at any level, is `TX0001` naming the nearest known key (`unknown config key ouput; did you mean output?`), and `defineConfig` reports it in the editor too.

## Presets

`presets` contain shared configuration only; they do not own entries. Nested presets apply depth-first, array order is preserved, and explicit project values apply last. Shared package lists form a stable exact union.

## Variants and utilities

A project's own variants and utilities are Tailwind's: `@custom-variant`, `@utility` and `@plugin` in the CSS entry. TX
reads them from your Tailwind with everything else, including what a variant targets. `tx.config.ts` cannot add a
variant, a utility, a theme namespace or a candidate catalog.

## `strict`

```ts
strict: {
  disableArbitraryLiteral: true,
}
```

Supported members are:

- `disableArbitraryLiteral: boolean`;
- invariant declarations `utilities`, `variants`, `contracts`, and `duplicateTokenAuthority`, which cannot weaken the built-in behavior.

Setting `utilities`, `variants`, or `contracts` to `false`, or `duplicateTokenAuthority` to `"allow"`, is an error. `strict: true` retains the default strict contract and does not disable arbitrary literals.

When `disableArbitraryLiteral` is true, a class string whose value, property or modifier the installed Tailwind parses in brackets (`p-[1rem]`, `[padding:3px]`, `bg-red-500/[0.3]`) is `TX1208` at the value. A class Tailwind parses more than one way is `TX1208` when any of its parses is arbitrary. An arbitrary variant (`[&>*]:`) is a condition and stays allowed. `tx.css.raw()` remains the explicit property-context escape.

## `packages` and `packagesPolicy`

Shared `packages` and entry `packages` are combined as a stable exact union.

Linking a package takes two lines: name it in `packages` and allow-list it in `trust`.

```ts
packages: ["@acme/ui"],
trust: { packageAllowlist: ["@acme/ui"] },
```

`trust.packages` defaults to `"allow-listed-packages"` with an empty allowlist, so a package named in `packages` but missing from `trust.packageAllowlist` fails with `TX1606` (`not in the trust allowlist`). See [`trust`](#trust).

**Which library CSS ships.** An entry loads the module shards of a linked package that define the names its sources import, with their static dependencies. `import { Badge } from "@acme/ui"` ships the rules Badge's modules use, not the whole library. These import forms name no export, so they load the whole package: `import * as ui`, `export * from`, a side-effect import of a script (`import "@acme/ui"`), `import()`, `require()`, and a name the library's index does not list. `import type` loads nothing, and a side-effect import of a stylesheet (`import "@acme/ui/theme.css"`) is not a module import. A package that no source imports loads no shard; its tokens and themes still apply. Imports are read from the entry's sources (the files whose classes TX compiles); a source file TX does not parse, such as `.html`, loads the whole package of every configured package its text names. A library's own lazily loaded components count: a literal `import("./x")` inside the library is followed, and a non-literal `import()` there makes the name load the whole package. A configured package that no source imports, for example one your code reaches only through another package that is not configured, ships none of its component CSS and the build warns with `TX1610`; add `import "@acme/ui"` to one of the entry's sources to ship the whole package. Every host and the CLI select the same way; there is no option.

Optional linked-package signing is configured for `tx package`:

```ts
packagesPolicy: {
  signing: {
    algorithm: "ed25519",
    keyId: "release-2026",
    privateKeyFile: "./keys/release.pem",
  },
}
```

The private-key path must remain inside the project boundary. The signature authenticates the routing index and transitively its shard digests.

## `build`

```ts
build: {
  minify: true,
}
```

`minify` affects final CSS output only. It does not change authoring semantics, provider acceptance, runtime residualization, or package reachability. With `minify: true`, the CSS file each entry's `output` names, written by `tx build` and `buildProjectOnce`, is minified by LightningCSS (a dependency of `@tailwind-x/core`, loaded only by a build that minifies): the same rules Tailwind printed, in fewer bytes. Off (the default), the file is Tailwind's output byte for byte. A minifier failure is `TX0001`, and nothing is written. Hosts that hand the CSS to a bundler (Vite, webpack, PostCSS) leave minification to the bundler's own CSS minifier.

`tx build` writes no CSS source map. A map would have to point at the authored `tx.create` sources and `@source`s, and that mapping is not designed yet.

## `typegen`

```ts
typegen: {
  output: ".tx",
  splitByDomain: true,
  documentation: true,
}
```

- `output` selects the contained generated root;
- `splitByDomain` partitions declaration files;
- `documentation` controls generated presentation text and never schema/build correctness.

Authoring facades and declarations are public generated surfaces.

Unknown `typegen` keys are errors (`TX0001`).

## `trust`

```ts
trust: {
  builtIn: "adapter-certified",
  packages: "allow-listed-packages",
  packageAllowlist: ["@acme/ui"],
  packageSigningKeys: {
    "release-2026": {
      algorithm: "ed25519",
      publicKey: process.env.TX_RELEASE_PUBLIC_KEY!,
      packages: ["@acme/ui"],
    },
  },
}
```

Package trust policy is enforced before selected shard payload reads. Semantic trust checks remain active after hydration. Every signing-key descriptor requires a non-empty `publicKey`; `algorithm`, when present, is `"ed25519"`, and `packages`, when present, is a non-empty list of non-empty package names. A misspelt key or a wrong value is `TX0001`.

## `dynamicValues`

```ts
dynamicValues: {
  mode: "css-variable",
  namespace: "tx",
}
```

`mode` is `"css-variable"` (the default) or `"forbid"`. Under `"forbid"`, every `tx.css.variable()` an entry compiles is `TX1305` at the call, and the generated types (`tx prepare`) give no key to `tx.css.variable()`, so TypeScript refuses the same declaration. The namespace is fixed to `tx`; another value fails before compilation. Dynamic values use static utilities and direct residual variable bindings. Runtime CSS generation is never configurable.

## Store

TX keeps what it derives from Tailwind (Level 1 and Level 2 knowledge, and the catalogue type layer) in a store at `<project root>/node_modules/.cache/tailwind-x/`. The directory is created on demand; there is no setting for it. Each record is named by the digest of its complete key, so a change to any input is a miss and a hit is never stale.

- The store is bounded to 64 MB and evicts least recently used records first.
- A corrupt, truncated or digest-mismatched record is deleted and recomputed.
- When the directory cannot be read or written (an I/O or permission error, or a symlink), the build fails with `TX0004`, which names the directory.
- `tx check` only reads the store. `tx build --no-cache` bypasses it, for plugins that read inputs TX does not record, such as the clock or the network.

**CI.** To keep builds warm, cache `node_modules/.cache/tailwind-x` between runs, keyed on the lockfile.

## Unknown keys

A key this page does not list, at any level, is an error (`TX0001: unknown config key <key>`, with the nearest known key when one is close), never inert state: a typo such as `ouput` would otherwise fall back to the default without a word.

The compiler's own guarantees (Tailwind as the only source of utility CSS, token validation, atomic output) cannot be disabled or replaced by configuration.

## `package`

The targets `tx package` writes, each an out-dir relative to the project root and inside it. A project-level key: a
preset cannot hold it. `tx package` needs at least one target; without `package` it fails with TX0001 naming the field,
and `package: {}` is TX0001.

```ts
export default defineConfig({
    entries: {
        app: {
            css: './src/styles.css',
            include: ['./src/**/*.{ts,tsx}'],
        },
    },
    package: { linked: 'dist/tx', precompiled: 'dist/precompiled' },
})
```

| Key | Target |
| --- | --- |
| `linked` | The linked package (an index per entry, its shards and sidecars) that applications with tailwind-x link. |
| `precompiled` | Precompiled CSS and JavaScript for applications without tailwind-x. |

`tx package` takes no target flags: one build writes every configured target from one revision, in one output
transaction. `tx package --watch` packages again on every change. The other options (`--entry`, `--name`, `--version`,
`--format`) are in the [CLI reference](cli.md#tx-package); the outputs are described in the
[library reference](packages.md#outputs).
