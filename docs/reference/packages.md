# Library reference

A library built with tailwind-x ships to two kinds of applications: TX applications link it (the linked target) and
compile its classes with their own Tailwind; applications without TX import its precompiled modules and CSS (the
precompiled target). The library's config names each target's out-dir (`package: { linked, precompiled }`), and one
`tx package` writes every configured target from one committed build. The walkthrough is
[Publish a library](../getting-started.md#publish-a-library); the command is in the [CLI reference](cli.md#tx-package)
and the configuration in [`package`](configuration.md#package) and
[`packages` and `packagesPolicy`](configuration.md#packages-and-packagespolicy). The section
IDs below (A–G) are stable; the code and consumers cite them. The file formats are in the
[architecture](../contributing/architecture.md#13-package-abi) §13.

The published packages are `@tailwind-x/core` (the compiler, CLI, hosts and the `tx` facade, a development dependency) and
`@tailwind-x/runtime` (the residual merge, recipe and theme helpers that dynamic styles import). Every other workspace of
the repository is private.

## Outputs

**Linked** (`package.linked`, the out-dir), per entry:

- `<entry>.txm`, the routing index: the package identity (`package`, the package's name, and `version`), one
  reference per module (shard file, digest, the modules loaded with it, its sidecars), the sidecars, the export map (G),
  the package-wide `imports`, a `manifestDigest` over all of it, and an optional Ed25519 `signature`
  (`packagesPolicy.signing`) that authenticates the index and through it every digest.
- `<entry>.modules/`: one shard per module, the classes the module's emitted code applies and its `[key, class]`
  assignments. Its filename contains the module id's hash and the full content digest.
- `<entry>.sidecars/`: `metadata` (the producer's Tailwind prefix and version), `contracts` (exported Style Contracts),
  `tokens` and `themes` (A). Each filename contains the logical sidecar id and full content digest. Logical ids in
  the routing index do not change when payloads change.

**Precompiled** (`package.precompiled`, the out-dir), per entry under `.tx-source/<entry>/`:

- `foundation.css`: the entry built with no candidates (preflight, theme, the library's own rules);
- one `.css` per module that applies classes: only the rules that module adds after the foundation;
- one `.js` (`.jsx` for a TSX source) per module: the residual with its types removed, importing `../foundation.css`
  and its own CSS first;
- `foundation.authored.css` when the library wrote CSS of its own (F);
- `tx-build.json` at the out-dir root: the routes, each file with its digest.

Both outputs are byte-identical on every machine for the same sources and identity. `tx package` owns the
subtrees it writes (`.tx-source/<entry>/`, `<entry>.modules/`, `<entry>.sidecars/`) and replaces their contents on each
run; every other file in the out-dir is left alone. Every configured target is published in one output transaction,
and each index `<entry>.txm` is atomically replaced after its content-addressed payloads are in place. The index
authenticates every shard and sidecar; stale payloads go only after the index swap. A caught rollback restores old
referenced payloads before atomically restoring the old index, then reclaims new-only payloads. An application's host
watches a linked package by its index alone and reads one authenticated generation; if a payload disappears during
reclamation or rollback, it retries the whole read, including trust and selection, at most twice. Persistent corruption
fails closed. A library rebuilt while an application's dev server runs reaches that server with no restart.

Only one publisher may write a physical output directory at a time. An exclusive `.tx-publish.lock` directory enforces
this before stale enumeration. If a publisher is interrupted and leaves that marker, stop every publisher of the output
directory, remove the empty lock directory, and retry `tx package`; the retry reclaims interrupted transaction
artifacts. If the transaction committed but removing the marker failed, the package is published and TX1611 warns
that the lock remains; restore permissions and remove the marker only after all publishers have stopped, before the
next publication. The index protocol protects readers across a process interruption, not general power-loss durability.

## A. Packages ship portable theme definitions

The `tokens` and `themes` sidecars carry the library's complete definitions with no entry-bound identity:

- **Token Contract:** its package-relative origin (`module`, `exportName`) and its leaves (namespace, path, value kind,
  exposure, metadata). The consumer derives the backing variables and identities.
- **Theme Family:** one complete family per contract, the library's root family included. It records its contract (by
  origin), its `defaultMode`, whether it was the producer's root (`producerRoot`), and its assignments as authored:
  literals, structured values, references to tokens of the same package by path, and native Tailwind references by
  name.
- **Resources:** each `animate` resource with its keyframes.

Token and theme sidecars are package-level: they apply whenever the package is configured, whether or not a source
imports it. A component that uses `bg-brand` without importing the token module still gets its tokens. The consumer
first authenticates the definitions against the producer's digests in the same sidecar (a mismatch fails closed:
TX1609 for contracts, TX1706 for families and resources), then rebinds and revalidates them as its own. Theme Overrides
are not shipped.

## B. The consumer projects package themes before its Tailwind state

For each configured package, the definitions are rebound into the consumer entry (contract identities come from the
package identity, module and export) and projected together with the local ones: one projection serves the whole entry.
Package handles such as `bg-brand` emit CSS, and the consumer's own code may use `bg-brand` too. The projection's rules
hold across the union: each contract has exactly one complete family; a leaf name is unique (a package token and a
local token with the same name, or a user `@theme` variable a package token owns, is TX1607); assignments are complete
and acyclic. Generated types include package tokens.

## C. Order and root ownership

The order is fixed: rebind the packages' definitions, apply application families that replace a package family (D),
elect the root, project. The root's defaults are on `:root` and every mode selector is `[data-tx-mode=…]`, so every
`attrs()` selects the entry's actual root.

- **A consumer with its own root family keeps it.** Package families are non-root; their values follow the consumer's
  root selectors and modes.
- **A consumer without a root family** (tokenless, or with only package contracts) takes its root from the packages:
  if exactly one package family has `producerRoot`, it becomes the root, with its `defaultMode`. The library's own
  precompiled `uiTheme.attrs("system")` produces `{ "data-tx-mode": "system" }`, which the consumer's CSS selects, and
  the consumer's `dark:` follows that root.
- **Several packages offering a root and no local root** is TX1608: define an application root theme, or re-theme (D)
  the package whose theme should own the root.
- **A package theme that does not own the root** has no selectors of its own; its precompiled `attrs()` set the mode for
  that element's subtree under the consumer's root.

## D. The consumer re-themes package tokens

`tx.packageTokens("@acme/ui", "uiTokens")` is the package's Token Contract in the consumer: a compiler-owned static
value typed from the rebound contract, with no runtime value.

- **Complete re-theme:** `tx.createTheme(tx.packageTokens(...), values)` replaces the package's family for that
  contract; it may be the root.
- **Partial re-theme:** `tx.createThemeOverride(tx.packageTokens(...), values)` targets that contract's family after
  replacement (the package's or the application's), is allowed under an application root, and is emitted under the
  root's mode selectors with its own `attrs()`.
- **Lookup** is by the package index's identity, never by JavaScript import paths. The specifier is the package name;
  `name` is the export name of the contract in its defining module, or `"<module>#<export>"` when several modules export
  one under that name. An unknown package, an unknown name or an ambiguous bare name is TX1602, listing the names.

## E. Identity

The definitions are part of the package payload digests, which enter the consumer's build identity through the package
index. A changed package theme invalidates the consumer exactly as a changed local theme does; an unchanged package
gives byte-identical consumer output.

## F. A linking application compiles the library's classes and keeps only the CSS the library wrote

A library published for both targets has `main` at its precompiled modules, so a TX application that links it imports
those modules and, with them, their CSS. The rule a library author sees: **an application that links your package
compiles every class your modules use with its own Tailwind and its own theme, and drops the CSS `tx package` generated
for them (preflight, theme variables, utilities and TX theme rules). It keeps the CSS you wrote, with your theme values.**
An application that does not link the package loads the precompiled CSS unchanged.

**Producer.**

- **Generated precompiled CSS is marked.** `foundation.css` and every module CSS file start with
  `/*! tx-precompiled <package>@<version> */`, the identity as for the linked target (`--name`, `--version`, else
  `package.json`).
- **The authored companion.** Next to `foundation.css`, the precompiled target of `tx package` writes
  `foundation.authored.css`: the CSS the library wrote, without what Tailwind and the TX theme projection generate.
  - It holds the library's own rules, `@font-face`, `@keyframes`, imported third-party CSS and `@apply` results; it
    holds no preflight, theme layer, utilities or TX theme rules.
  - **Theme variables keep the library's values.** Each `var(--name)` without a fallback, where `--name` is a theme
    variable the full `foundation.css` defines, becomes `var(--name, <value>)` with the library's value. A variable the
    application defines keeps the application's value; one it does not define resolves to the library's.
  - **TX token variables are rejected.** A linking application rebinds the library's tokens and may re-theme them, so
    the companion cannot carry their values. Authored CSS that reads one (a bridge variable such as `var(--color-brand)`
    or a backing variable of the projection), directly or through a theme variable's value, fails
    `tx package` (its precompiled target) with TX1601, naming the variables. Themed styling belongs in `tx` styles.
  - It is written only when it has a rule; `foundation.css`'s marker then names it:
    `/*! tx-precompiled <package>@<version> authored=foundation.authored.css */`. `foundation.css` is otherwise
    unchanged, and `tx-build.json` records the companion with its digest.

**Consumer.** The Vite host (`load`) and the webpack CSS pre-loader (also under Next) read every `.css` file the bundle
imports, `node_modules` included:

- a marked file whose package every entry of the build links, at the marker's version, is replaced by its companion's
  content when the marker names one (watched as a dependency), otherwise by nothing;
- unmarked CSS, and marked CSS of a package no entry links, pass through unchanged;
- a package linked by some entries of one build and not by others is TX1602, naming both sets: one CSS file serves
  every entry that imports it;
- a marker naming a linked package at another version is TX1602: the precompiled and linked outputs are from different
  releases.

A library class built on something only the library's CSS defines (a plain `@theme` value, an `@utility`, a
`@custom-variant`, a JavaScript `@plugin`) fails the application's build with TX1602, naming the package, module and
class: the application's CSS defines the same. Both use the same Tailwind `prefix()`, or none.

**Limits.**

- The PostCSS host replaces only the root it is configured on, so with PostCSS alone the precompiled CSS the
  application's JavaScript imports is kept and the library's classes ship twice
  ([integrations](../guides/integrations.md#postcss)).
- On Tailwind 4.1 and later an application emits only the theme variables it uses, so a default variable the
  application overrides but does not use reaches the library's authored CSS with the library's value.
- A JavaScript `@plugin`'s base styles are part of the companion.

## G. Selection by imported names

**An application loads the shards of the package modules that define the names it imports from that package, with
their static dependencies.** It reads imports from the files whose classes it compiles.

**Producer: the export map.** The index's `exports` maps each exported name to the modules whose shards serve it and
to the other packages its declaring modules import; `imports` is the package-wide union.

- Each exported name resolves to its declaring module through `export { a as b } from`, `export *` (never for
  `default`), `export * as ns`, local aliases and `export default`. Type-only exports are left out. A re-export of
  another package's name is served by the re-exporting module.
- A name's modules are the shard modules in the closure of its declaring modules: static imports and re-exports, and
  literal `import("./x")` and `require("./x")` of the package's own modules, so a lazily loaded component counts. A
  closure with a non-literal `import()` or `require()` makes the name list every module.
- Names are package-wide, not per subpath: a name exported by two subpaths selects both declaring modules.

**Consumer: selection.** A bare specifier belongs to the package that resolves it (the nearest `package.json` of the
resolved file), else to `pkg` of `pkg/subpath`:

| Import form | Selects |
| --- | --- |
| `import { A, B as C } from "pkg…"`, `import D from "pkg…"` (name `default`), `export { A } from "pkg…"` | the modules of each name |
| `import type …`, `import { type A }`, `export type … from` | nothing |
| a side-effect import of a stylesheet (`.css`, `.scss`, `.sass`, `.less`, `.styl`, `.pcss`, `.postcss`) | nothing (F owns package CSS) |
| `import * as ns`, `export * from`, a side-effect import of a script, `import()`, `require()`, `import x = require()` | the whole package |
| a name the export map does not list | the whole package |

- A source file TX does not parse selects the whole package of every configured package its text names.
- Selection follows package imports: selecting a name adds its `imports`, selecting a whole package adds the
  package-wide `imports`, until nothing changes. A package no source and no selected name imports loads no shard.
- The selection is part of the revision: a changed import changes the selected shards in the next revision, in a
  development session as in a build. Every host selects the same way; there is no option.

**Invariant and limit.** The shards loaded for a package cover every package module the entry's sources reach through
their imports of configured packages, directly or through other configured packages. Outside the guarantee: a file
outside the entry's sources, and a configured package reached only through a package that is not configured. A
configured package that selects no module is the warning TX1610; `import "<package>"` in a source ships the whole
package.
