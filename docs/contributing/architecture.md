# Architecture

How tailwind-x (TX) is built: its packages, processes, knowledge of Tailwind, store, pipeline, failure behaviour and
invariants. It is written for contributors. What users write and see is in the [guides](../README.md#guides) and the
[reference](../README.md#reference); which key a class goes under and how styles merge is in
[keys and merging](../reference/keys-and-merging.md).

Section numbers are stable: comments in the code cite them (`architecture §7`).

## 1. What TX is

TX is a **residual static compiler** for a closed TypeScript styling language whose values are the user's own Tailwind
classes.

- **Closed language.** Authors write styles with `tx.*` calls in TypeScript. Every value is a static Tailwind class (or a
  token, variable, recipe or contract built from them). TX evaluates the language statically and rejects what it cannot
  prove.
- **Tailwind is the only source of truth.** TX owns no Tailwind fact. Every fact about a class — its CSS, its key, how
  it merges — comes from the user's own installed Tailwind, asked through Tailwind's own design-system API.
- **Residual only.** Production ships the irreducible residual: static class strings where the result is known, and the
  smallest runtime merge (`@tailwind-x/runtime`) only where a value is dynamic.
- **Keys are CSS.** A class is written under the CSS property it sets, named as in CSS-in-JS. Merging is key:value last
  write wins, class by class, with no exceptions. TX never rewrites, lowers or reinterprets a class. There are no
  directional keys ([keys and merging](../reference/keys-and-merging.md#1-the-two-rules) §1).

## 2. Supported environments

| Tool | Range |
|---|---|
| Node.js | `^22.18.0`, `^24.11.0` or `>=26.0.0`, on Linux, macOS and Windows |
| Tailwind CSS and `@tailwindcss/oxide` | every 4.x release, installed by the user's project |
| Hosts | Vite 8, webpack 5, Next.js 16 (webpack), PostCSS 8, the CLI |
| TypeScript | 5.0 or later, for the generated types |

The tests pin two Tailwind *edges*, 4.0.0 and 4.3.5. The `tailwind` package's live tests also run 4.1.x and 4.2.x, where
behaviour differs, and a scheduled workflow checks every published 4.x release ([testing](testing.md#guards)).

## 3. Top view

### 3.1 Data

Each datum has one owner and is either a source of truth or a pure function of other data.

| Datum | Source of truth | Derived by | Lives |
|---|---|---|---|
| D1 author program, CSS entries, `tx.config` | project files | — | — |
| D2 Tailwind install | the user's `tailwindcss` and `@tailwindcss/oxide`, resolved from the project root | — | — |
| D3-L1 Level 1 knowledge | D2's own `index.css` (default theme + utilities), no project input | user-code host + `model` `LevelOneKnowledge` | memory + store, per package digest |
| D3-L2 Level 2 knowledge | the project's `@utility`/`@plugin`/`@config` roots and the classes its theme adds or changes, plus their recorded reads | the same function, incrementally | memory + store, per state digest |
| D4 class facts | D3-L1 ⊕ D3-L2 under the stable-key rule (§4.3) | `model` `Knowledge.fact` / `Knowledge.deriveUsed` only | records |
| D5 logical style graph | D1 analyses + D4 | compiler | memory, per entry |
| D6 outputs | D5 + D4 + Tailwind's live CSS | emitters | staged, then committed atomically |
| D7 session state | the committed revision + memos + the retained Tailwind compiler | session | memory |

### 3.2 Actions

`version`, `init`, `prepare`, `check` (with `--watch`), `explain`, `build`, the dev session of a host, `package` (with
`--watch`), `inspect` (`token`, `theme`), `doctor`. Every action runs one pipeline, or a prefix of it:

```text
resolve → load state → Level 1 (hit or derive) ∥ analyze files → theme pass → (reload with the projection | new
values) → Level 2 incremental → compile entries → link packages → candidate union → Tailwind CSS → residualize
→ render types → commit
```

Level 1 runs in the user-code host and the analysis in the session's process, each needing only the loaded state, so a
load runs them at the same time (one stage, `level 1, analyze`); Level 1's failure is reported first, as in turn.

The entry's files depend on the state's `@source`, and the theme projection depends on the entry's modules. So the state
first loads with the projection the entry had last (on a cold start, the hint the store holds, §7; else none). The
compiler's theme pass then builds the projection from the analyzed modules and Level 1's theme surface. A changed
Tailwind half reloads the state in the live child; changed values alone are sent as they are (§4.4). Every path ends in
a state loaded from the entry CSS and its projection, so one-shot equals incremental (I1).

A stored build (§7) reads Level 1's head, Level 2 and the facts of its classes from the store. The user-code host then
derives no knowledge: it loads the state, builds the CSS and scans. It builds Level 1 and Level 2 of the state only when
a class's fact is missing, or, in a dev session, between edits (`warm`).

### 3.3 Interfaces

The authoring facade and its generated types; `tx.config`; the CLI; the host plugins; the residual ABI; the package ABI;
the diagnostics codes; the session API and extension ports.

## 4. Knowledge

### 4.1 Evidence

Evidence is what Tailwind itself says about classes, from its design-system API.

**The class universe.** A state's classes are the names it proposes whose compile emits CSS. Tailwind's `getClassList` is
its completion list, so it is one source of proposals and not the language: it leaves out classes Tailwind compiles
(`rounded`, `filter-none`, `max-w-screen-md`) and can name one that emits nothing. The proposals are the list, the registered static
utilities, the functional roots with no value, and per Level 1 root the values its own compile shows: the theme values
(`keysInNamespaces`) of the namespaces it looks an unknown value up in, and the words its compile function holds. A word or
a theme value is only ever a proposal. What Tailwind hides from all four is outside the universe: the compiler still takes
it, and says which class the types do not list (§4.6). Variants are the same: an offered segment is a suggested or theme
value under which a class compiles to CSS. Evidence keeps, beside the classes, the proposed names that emit nothing with
their theme reads, because a project's theme can make one a class (`inset-shadow`).

Per class:

- the AST declarations by target and at-rule, in order (`compileAstNodes`);
- the variant structure;
- the class order (`getClassOrder`);
- the theme entries;
- per utility root, the theme namespaces it requests: the `theme.keysInNamespaces` calls observed while Tailwind answers
  `getCompletions` for that root. Value and modifier namespaces are told apart by call order;
- per class, the theme reads of its compile: every theme key it looked up, found or not, and every namespace it
  enumerated, observed at Tailwind's theme while the class compiles;
- per utility name, its number of registrations (the core, `@utility`, plugins and configs each add one), the prefix
  and the `important` flag.

Facts come from AST declarations, never from serialized CSS. A test checks that they equal the facts of Tailwind's
printed CSS over the whole catalogue of every tested edge.

`__unstable__loadDesignSystem`, `compileAstNodes`, `keysInNamespaces`, the theme's value map and the utilities registry are
internal Tailwind APIs that exist on every 4.x release. The host checks them when a state loads, so a release that changes
one fails with a diagnostic. A state whose reads cannot be recorded recompiles every class.

### 4.2 Derivation

`Knowledge` (`model`) is built in one linear pass over the evidence: `new LevelOneKnowledge(levelOneEvidence)` for Level 1,
`new ProjectKnowledge(levelOne, levelTwoEvidence)` for a project state. It builds:

- the readers and writers of every helper variable, transitively, at the same target ([keys and merging](../reference/keys-and-merging.md) §3.3);
- the certified defaults (keys and merging §3.4);
- the value properties of every functional root (keys and merging §3.1 step 8);
- the (key, cells) posting lists and the order used for certification (§4.3);
- the token-namespace roots: a root qualifies for token namespace `--N` when it requests `--N` among its value theme keys.
  TX1407, a defensive guard, compares these records between the composed state and the environment; no known 4.x
  project makes them differ.

`knowledge.fact(class)` (a catalogue class) and `knowledge.deriveUsed(evidence)` (a used class outside the catalogue) are
the only constructors of a class fact — key, cells, target path — and `knowledge.flags(class)` gives its narrowing flags.
The compiler, typegen and linker read class facts; none of them decides a key or a cell.

### 4.3 Level 1, Level 2 and the stable-key rule

- **Level 1** is the evidence of `@import "tailwindcss"` exactly as the installed package ships it, with no project
  input. It is derived once per installed package and stored. Its key is `KNOWLEDGE_CODE_VERSION`, the Node major, and the
  package's content digest (its `package.json` plus every file the host loaded from it). Level 1 is a pure function of
  that key, so the key's digest is its evidence digest, with or without the store; the evidence itself is never hashed.
- **Level 2** is what the project adds or changes, compiled in the project's state. A class's compile is a function of
  the registrations of its name or root, the theme reads it makes, the prefix and `important`, so Level 2 compiles
  exactly:
  - the proposed names Level 1 did not try;
  - the classes of a name or root whose registrations differ (`@utility`, `@plugin` or `@config` register or override
    it). A root is any `-` prefix of a class name, after the prefix and a negative sign, so no name is parsed and a
    longer root the project registers (`@utility bg-red-*`) still reaches `bg-red-500`;
  - the classes, and the names that emit nothing in Level 1, that looked up a theme key whose entry the project adds,
    removes or changes (value or options, so `@theme inline` too; theme entries carry the theme prefix and lookups do
    not, so they are compared without it), or enumerated a namespace holding one (`container` and the breakpoints);
  - every class, when the prefix or `important` differ or the reads could not be recorded.

  A compiled name that emits nothing in the project is none of its classes. The others are placed among Level 1's order by the project's own comparator; every other class keeps its
  Level 1 rank. Its key is the Level 1 digest, the state's CSS closure bytes and the recorded read set (modules, files and environment
  reads of plugins and configs). It is derived incrementally and stored.
- **The stable-key rule:** *A Tailwind class keeps the key Tailwind's own stylesheet gives it, in every
  project. Plugins and `@utility` never move it. A variable or default Tailwind's own utilities don't know is placed by
  your project's utilities. Merging (cells, narrowing flags) is still decided by your whole project's stylesheet.*
  - A Level 1 class keeps its Level 1 key.
  - The readers and certified defaults of a variable that Level 1 knows come from Level 1. A variable Level 1 does not
    know is placed by the project's readers, so `[--card-gap:12px]` goes under `gap` when the project's `card` utility
    declares `gap: var(--card-gap)`.
  - Cells come from the class's CSS in the project. Certification is project-wide, by a bounded closure through the
    posting lists: only flags a Level 2 class can change are recomputed. A Level 1 class's merge facts change only
    when one of its variables is read, or becomes a helper, in the project's classes alone (its readers, writers and
    defaults stay Level 1's), so only those classes are derived again; every other class keeps its Level 1 sketch.
    Contracts follow the key.
- **Used classes outside both levels** (arbitrary values, modifiers) get facts from their own evidence and the merged
  indexes, through the same function, so the compiler and the generated types agree.

### 4.4 Values, tokens and themes

Knowledge is value-free. The Tailwind-facing half of the theme projection binds token names to `var()` references, so a
token value edit never re-derives knowledge. CSS is always Tailwind's live output for the real composed CSS, including its
own theme variables. Tailwind inlines a few values (shadows); every used class's facts are re-checked against its real CSS
at each commit, and a difference is reported.

- **The projection** (`model` `ThemeProjection`) has two halves, appended to the entry file's bytes as
  `<file>\n<tailwind>\n<values>`:
  - `tailwind`: the `@theme inline` bridges to entry-scoped backing variables (`--tx-<scope>-<namespace>-<name>`),
    build-static and resource `@theme` values with their `@keyframes`, and the dark variant;
  - `values`: the private, entry-scoped aliases for native defaults and their dependencies, and the mode and override rules.

  Only the Tailwind half enters knowledge: the Level 2 key is the user closure with the digest of that half. New values
  rebuild the host's retained compiler alone (`themeValues`). Tailwind compiles the whole composed CSS. Native references
  are certified against the consumer's installed default values and their dependency closure at Level 1, not mutable public
  theme slots. Each text token has one companion schema, including override assignments; every mode and assigned override
  sets the complete vector, resetting absent slots. Unassigned tokens inherit.
- **Exposure from evidence** (`model` `themeSurface`): a namespace a variant resolves in is build-static (Level 1 records
  each variant's resolved namespaces; on 4.0 to 4.3 these are `--breakpoint` and `--container`); else an `animation`
  root's value namespace is a resource; else it is runtime. A namespace's keys are those of the classes its theme names
  make, and the value checks (TX1261) read them.
- **Checks only the bytes can make** run in the user-code host: an `@theme` variable of the project's own stylesheets
  that a token also declares (TX1257), and a `@custom-variant dark` the mode condition replaces (TX1268, informational).
  TX1407 is a defensive guard: it compares the recorded theme-namespace records of the project's roots in the composed
  and environment states (Level 1's roots are Tailwind's code and equal in both). No known 4.x project triggers it.

### 4.5 Structural edits

| Edit | Re-derived |
|---|---|
| token or `@theme` key added or removed | reload, the class-list diff, the new classes, the certification closure |
| token value changed | nothing in knowledge; the new values go to the host, which recompiles the composed CSS |
| `@utility` edited | that root's classes and the closure |
| plugin or config edited | the user-code host respawns; the roots the plugin registers |
| a theme change no rule above covers | Level 2 whole over the project catalogue |
| Tailwind upgraded | a new Level 1 |

Incremental equals from-scratch, byte for byte, for every edit kind and its undo (invariant I1).

### 4.6 The language at compile time

The surface is [keys and merging](../reference/keys-and-merging.md) and the [styling guide](../guides/styling.md); this section says where each rule runs. Every form is a
`ModuleAnalysis` node (frontend), a compile rule over class facts (compiler), and a type from the same knowledge (typegen,
I8).

- **What the compiler asks first.** Before compiling an entry the session asks the host in two rounds (`prefetch.ts`):
  every written class and each declared variable's root probes, then what each variable reference materializes. Each
  array value of two or more classes is also a bundle, and the same `facts` request returns its classes' positions from
  one `getClassOrder` over the bundle. Positions compare only within their bundle.
- **Bundles (TX1211).** `model` `BundleCheck` decides each pair of a bundle at one path from the two facts' declarations,
  by target and condition, per writing mode: a link, a reset modifier or a narrowing that wins the cascade is accepted.
  The cascade is importance first, then the bundle's order.
- **Narrowing without certification (TX1213, info).** The one merge takes an optional observer, called when a later
  class only narrows an earlier one and cannot beat it. Utility rank proves the cascade only for writes on the root
  subject at root specificity with no nested condition (keys and merging §4.3); model certifies the class's retained
  declarations before comparing ranks. A failed scope proof cannot use the importance shortcut either. The builder
  (fields of one style) and static folds (`tx.props(a, b)`) report through the observer. So the rule still has one
  implementation (I5), and the runtime never passes the observer.
- **Variables.** `tx.css.variable(key, { name })` is `--tx-<namespace>-<name>`. The namespace is the root `package.json`
  name, else the entry id. A `.ref` materializes `<root>-(--tx-…)` on the widest root that the key's probes qualify
  (`variable_probe.ts`, shared with typegen). A `.set` in a static `tx.props` folds into its `style`.
- **Recipes.** A recipe compiles to `__txRecipe.createRecipe` / `createSlotRecipe` from `@tailwind-x/runtime/recipe`
  (I13), retaining references to existing handles and lowering inline styles to handle literals. A literal call-site
  selection of a plain recipe with static styles folds through that same runtime function. A default, a compound or
  a static selection that names an undeclared axis or choice is TX1006.
- **Contracts.** `tx.defineStyleContract(name, { keys })` compiles to `{}`. A value
  (`const v = contract.style({...})` at the top level) is a handle certified on every path by `model` `KeyAdmission`:
  TX1301 for a property outside the keys, TX1302 for another element (the class's target, or a variant that styles
  another element), TX1304 for a `utilities` class or a marker, TX1305 for a variable. Any other use of a contract is
  TX1003.

## 5. Packages

Dependencies point down. Each package has one responsibility and is the single writer of what it owns.

| Package | Responsibility | Owns | Never |
|---|---|---|---|
| `@tailwind-x/runtime` (published) | residual execution | `mergeAssignments` (the one merge), merge and recipe kernels, residual types | depends on anything |
| `@tailwind-x/model` | pure rules and records | the key set, the key rule, `Knowledge` (Level 1, project, class facts), Level 2 prediction, the typed cell codec, the diagnostics catalogue, `defineRecord` schemas, hashing, UTF-8 order, the config schema | I/O; imports Tailwind |
| `@tailwind-x/tailwind` | the only code that runs Tailwind, Oxide, plugins and `tx.config.ts` | the user-code host child and its client (`TailwindHost`), evidence extraction, retained incremental compilers, read-set recording, the scanner | decides a key itself |
| `@tailwind-x/frontend` | closed static evaluation of one source file (oxc-parser) | `ModuleAnalysis` per (file, content digest): IR, owned ranges, projection, imports, raw spans; embedded Vue/Svelte/Astro/MDX regions in file coordinates | sees Tailwind or knowledge |
| `@tailwind-x/compiler` | TX semantics per entry | the style graph, assignments, merge (through runtime), contracts, tokens and themes, recipes, variables, package linking (shard selection, shard checks, the Style Contract and Token Contract ports, rebinding and root election of package themes), the candidate union, residual edits and the classes each module's residual carries, the style expressions each module's compile owns (each `tx.*` call and each certified `contract.style()` call: what Tailwind's scan reads blanked, so no compiled class is read again as a raw class), package artifacts | builds CSS; renders types |
| `@tailwind-x/typegen` | the `.tx/` declarations | the catalogue layer (per catalogue id: knowledge digest ⊕ the entry's theme input) and the entry layer (its style properties, written per entry with no type parameter) | classifies classes |
| `@tailwind-x/session` | revision owner and every side effect | session state, the store, the resolver child, the transaction, deltas, the watch plan, proposals, query ports, stage timings, linked packages' location, trust and authenticated reads, the package source and the linked writer | makes semantic decisions |
| `@tailwind-x/hosts` | Vite live and Frame, webpack, Next, PostCSS | host-native state only | builds its own engine |
| `@tailwind-x/cli` | commands, reports, the TUI | exit codes, output formats | — |
| `@tailwind-x/eslint` | the lint rule | — | — |
| `@tailwind-x/core` (published) | public types and subpaths, the generated files' types under `/internal`; bundles every private package | hand-written public types | — |
| `@tailwind-x/testkit` (private) | recorded evidence, `RecordedTailwindHost`, edge installs, fixtures, browser and packed-consumer harnesses | — | is a dependency of anything published |

The table is code: `packages/testkit/src/workspace.ts`, enforced by a layout test. Further enforcement:

- package dependencies plus oxlint `no-restricted-imports`;
- `model`, `frontend`, `compiler` and `typegen` never import `node:fs`, `node:child_process` or `tailwindcss`;
- architectural tests: key, cell and flag construction only in `model`; one merge module reachable from the runtime, the
  static fold and the linker.

The apps of `examples/` (a design system, a dashboard and a React showcase) are private workspace packages, not packages of
this table: they consume only the published `@tailwind-x/core` and `@tailwind-x/runtime` (and each other), the root `pnpm build`
builds the packages without them (on a fresh install the `tx` command exists only after that build), and the packed
`examples` case of `scripts/verify-package.mjs` checks them.

Publication: `@tailwind-x/core` and `@tailwind-x/runtime`, ESM-only. The facade inlines every private package. Workspace
packages resolve to source through the `@tailwind-x/source` export condition during development and tests.

## 6. Processes

```text
host process (Vite / webpack / Next / CLI)
 └─ session (main): frontend, compiler, typegen, store, pipeline — never runs foreign code
     ├─ resolver child: oxc-resolver; env = PATH, HOME, TMPDIR, NODE_COMPILE_CACHE only; 30 s deadline → TX1810
     └─ user-code host child: Tailwind, Oxide, @plugin/@config, tx.config.ts; module.registerHooks + fs read recording;
        a deadline on every request; crash, exit or deadline → kill, diagnostic, previous revision kept, respawn next run
```

- Both children spawn at session start, in parallel with engine load and store reads.
- Knowledge is derived inside the user-code host, so Tailwind's catalogue never crosses IPC; only format-1 records do.
  Tests build the same `Knowledge` in-process over recorded evidence.
- `tx.config.ts` evaluates to data. A value that cannot be serialized is a config diagnostic.
- **Reload.** A change to the Tailwind package, a plugin, a config or a helper module changes its recorded read set. A
  relative or absolute import also records which file it chose, in Node's own order: each name tried before it (its
  presence; one Node cannot use, a link cycle, counts as absent), for a directory its `package.json` and the `main` it
  names before its `index`, and where the chosen name leads (its real path), so a link pointed at another file, even one
  of the same bytes, or an earlier name created since (`./palette` finding `palette.js` before `palette.json`) changes
  the read set although every module keeps its bytes. Imports inside a package (`node_modules`), and bare or `#` ones,
  are the package's: an install changes them. An environment variable is read as the host was spawned with it (the
  session's environment, as a host spawned now is given it: no `NODE_PATH`; names matched as the platform
  matches them, in any case on Windows); what the child's own code writes, a `.env` loader filling it from a file
  whose read is recorded (dotenv through `node:fs`, Node's own `process.loadEnvFile` by its argument), is the child's
  state, not an input. The
  session respawns the user-code host (clean module cache, fresh native Oxide addon) and re-derives what the changed
  digests invalidate.
- **Standby.** Once a dev session has knowledge in the store, the host keeps one standby child ready that reads Level 1
  from its store record and runs no user code; a standby promoted to user-code host is replaced at once. The next fresh
  user-code host (a respawn, a crash, a failed load) is the standby when its own reads (the Tailwind package's) still
  hold and it was spawned in the session's environment as it is now, awaited while it still reads Level 1; otherwise it is stopped and a child spawns as before. A failing standby is
  stopped silently. One-shot commands never ready one.
- **Two read sets.** The host's read set is everything the process read: the respawn check uses it. A state's own reads
  (`stateReads`) are what its load and later work read, plus everything the first import of each module it requests read
  (Tailwind, Oxide, each `@plugin` and `@config`) and those modules' import closure and package scopes, even when Node
  answers from its module cache. They are the same whatever the process read before: a config evaluated first, another
  entry's state, a reload or a fresh host. A revision's inputs, its watch plan and Level 2's key are made of a state's
  own reads. Bytes given in place of a file's (a proposal's overlay, a CSS override) are the state's read of that file
  and never the process's, so they never respawn the host.
- **Level 2 per state.** The user-code host keeps the Level 2 it derived for the last four states it loaded, keyed by
  every input of the derivation: the project root, the entry as Tailwind compiles it (its stylesheet path, an overlay's
  bytes, the projection with its current values), Level 1's evidence digest, prefix and package directory, the Tailwind
  package's version and reads, and the state's own reads. A state loaded again under the same key, as when one host
  serves several entries in turn, derives nothing: facts are answered under a new resolver over the state's own design
  system, and TX1407's namespace changes are computed again. A derivation that read anything past the load is not kept,
  as the store keeps none (§7). A new Level 1 or `dispose` empties it; a respawned host starts empty.
- **Watching.** Every host puts the session's watch plan on its own watcher: Vite's `server.watcher` (HMR on or off),
  webpack's file, missing and context dependencies, PostCSS dependency messages, and the CLI watch loop's file watchers
  (`tx check --watch`, `tx package --watch`). The session owns normalized discovery contexts, resolver metadata reads
  and the latest real attempted inputs per entry, whether an attempt throws or returns blocking diagnostics. Each recorded
  resolver read carries its lookup spelling and physical path, shared by watch membership and the reverse index of resolver
  answers; missing paths retain their spelling, and a new observation follows a retargeted link. No realpath work is done
  by the watch matcher or metadata invalidation on an event. This evidence includes observed source, resolver and host
  reads and explicit missing paths, independent of committed outputs; it is
  replaced on the next real attempt and reconciled on commit, never by a proposal or inspection. The watchers admit events
  from the same plan rather than infer sources from suffixes or the finite committed listing. A config edit builds an isolated
  successor; the active commit survives a rejected attempt and the successor's repair inputs are watched until replacement.
- NODE_PATH plays no part in resolution. Tailwind is resolved from the project root or not at all (TX1402).
- Tailwind's own resolution of `@import`, `@plugin` and `@config` runs inside the user-code host, the way Tailwind's
  Node integration resolves them, under the host's environment (NODE_PATH removed) and its request deadline. The
  resolver child answers the session's questions (where Tailwind, sources and packages are); it never loads user code.

## 7. Store

- **Location:** `<project root>/node_modules/.cache/tailwind-x/`, created on demand. There is no setting. CI keeps builds
  warm by caching that directory, keyed on the lockfile.
- **Records**, each format 1, written through a generated codec, read through its validator, and named by the digest of
  its key:
  - **Level 1 knowledge** (`tx-level-one`): evidence, summary, sketches and surface. The host reads and writes it by
    path. Its key is the Tailwind package's whole content and the prefix. It is stored in a compact form (`model`
    `codecRecord`): what Tailwind's classes repeat (declarations, parses and `@property` lists of the catalogue, the
    sketches' keys, cells and variable lists, the summary's keys) is kept once in a table and named by index, the
    summary's property lists and static classes are kept by row, only for the classes that have them, and a read
    rebuilds the same value.
  - **Level 1's head** (`tx-level-one-head`): its theme surface, under the same key. A stored build reads the head
    instead of the Level 1 record, and keeps that record in use.
  - **Level 2** (`tx-level-two`): the host's `level2` reply for one loaded state. Its key is Level 1's key digest, the
    entry stylesheet, the state's own reads outside the Tailwind package (§6), and the projection's Tailwind half; the
    values half never changes Level 2 (§4.4). When a build that read it needs a fact the store lacks, the host derives
    the state's Level 2 and replies with its summary's identity alone (`level2` with `summary: false`, §10), which must
    be the stored summary's state (`sameState`), else TX0001.
  - **The state's facts** (`tx-level-two-facts`): every fact and bundle order its builds asked for, under Level 2's key
    and summary digest. It is a separate record, so a new class rewrites it and not the reply.
  - **The catalogue type layer** (`types-catalogue`), keyed by catalogue id and the typegen options: its probe set is a
    function of the id's inputs and the code version, so a hit plans no probe. The summary digest covers the project's
    reads by content (no paths) and the variant records; a layer whose probes read more than the summary covers (a
    plugin that reads a file or variable for a class) is rendered, and kept neither in memory nor in the store. Each read
    counts once, placed by what it selected and not by how it was looked up: a file of an installed package as
    `node_modules/<package>/<path in it>`, another file by its path from the project root, a variable by its name. So an
    install the project inherits, the same packages linked into its own `node_modules` and a copy elsewhere give one
    digest, and swapping two variables' values changes it. A layer's directory is named by its id and its answers,
    settled or not: two entries whose states share a summary and answer otherwise write a layer each, and the same
    answers are one layer whichever process read the plugin's file. A state
    loaded again for a revision's types, or by a host for a stored Level 2, is the revision's when its digest is, or when
    its knowledge without the project state is and its reads and the revision's are one within the other: a cached plugin
    carries the reads it made while classifying, for this entry or another, into the next load, and a fresh process makes
    them only once a class needs them; a read of other bytes is in each and not the other. A candidate query compares the
    knowledge alone and then checks every committed read on the disk by path, naming the one that moved.
  - **The projection hint** (`tx-projection-hint`): an entry's last projection CSS, both halves, keyed by the entry, its
    configuration and its stylesheet's path and bytes. It is no knowledge, only what a cold start loads the state with
    (§3.2): the theme pass still decides, so a stale hint costs the reload a cold start had without it, never a byte. It
    is written only when it changed.
- **Nothing a load did not read.** Level 2 and the facts are written only when the state has read nothing outside the
  Tailwind package since its load: a plugin that reads a file while a class compiles keeps that state out of the store.
  The host loads Oxide with the state, so Oxide's own reads are the load's.
- **Keys are complete.** A one-byte change to any input gives a miss; the host's read set is a subset of the key; a change
  of code version gives a miss. Every hit is the same pure function of the same digests, so the store is never wrong.
  Plugins that read unrecorded inputs (clock, network) are outside the guarantee; `tx build --no-cache` bypasses the store.
- **Failure:** a corrupt, truncated or digest-mismatched record is deleted and recomputed. An I/O error, a permission
  error or a symlink is TX0004, naming the directory. `tx check` only reads. The store is bounded to 64 MB, least
  recently used first.
- **Vitest `fsModuleCache`:** the TX Vite plugin registers Vitest's cache-key hook (`defineCacheKeyGenerator` or
  `experimental_defineCacheKeyGenerator`, when present) and returns `false` for every module whose transform or CSS
  output reads cross-file TX session inputs (and for project source files before the session commits), leaving
  unrelated and `node_modules` modules cacheable.
- **Child-side selector-class index:** the child's retained selector-class index is keyed by the exact committed CSS
  text it derives from (following the committed `PrintedSheet` pattern), so every candidate-query answer stays
  history-independent.

## 8. Performance

| Grain | Work | Memo | Key |
|---|---|---|---|
| installed Tailwind package | Level 1 | memory + store | §4.3 |
| CSS state | Level 2, recorded namespaces | memory (the session's, and the host's for its last four states, §6) + store | §4.3 |
| knowledge digest | the catalogue type layer | memory + store | Level 1 ⊕ Level 2 digest + typegen code version |
| file | `ModuleAnalysis` | memory (LRU) | frontend version + bytes + import-resolution digest |
| entry | style graph, candidate union (the compile's classes and Oxide's over each module's text with the style expressions the compile owns blanked), theme projection, entry types | memory | knowledge digest + analysis digests + package shard digests |
| edit | changed files → affected entries → union delta → retained compiler `build` → transforms of changed modules → types after commit | retained compiler in the host | committed union |

An entry keeps its last revision, and runs no stage, when every file event since its run is a content change of a file
that another entry's revision depends on and its own does not. A revision depends on its module files, the files Oxide
scans for it, the resolver metadata for its links, every file its state read when its run ended (§6; a plugin's reads while classes compile included) and,
for a config evaluated from a file, that file, each under any of its names (a symbolic link and its target are one
file; a link is followed where it points when the entry is judged, and so is a loaded state's read when a change may
reload it). A file no entry knows (a `tsconfig.json`, a new or deleted file) makes every entry run, and so does an entry
whose run's reads are unknown or one of whose reads no longer holds when it is judged (a file or a link read with other
bytes, an environment variable changed), whatever the events name.

Types render after the commit in dev and `check --watch`; a
one-shot build (`tx build`, `buildProjectOnce`) commits them with its CSS in one output transaction, before it exits.
A one-shot run (`tx build`, `tx check`, `tx package`, `buildProjectOnce`) reads or renders each entry's catalogue layer
right after the entry runs, while the host holds its state; the render after the build takes the layer at the entry's
turn, in entry order, and stores it, or raises its failure, there, so no state loads again for its types. Every render
starts with the entry whose state the host holds. A dev host's render after a commit stops, writing nothing, when the next
event's apply waits behind it. Pending work resumes for the current commit after the queued applies settle, including
when an apply fails without committing.

`scripts/bench` measures the host against plain Vite with `@tailwindcss/vite` on the same machine.

## 9. Ownership, failure and recovery

| Datum | Owner | Failure | Behaviour |
|---|---|---|---|
| D2 | user-code host | Tailwind missing | TX1402 before any publication; no fallback to a copy of TX's own |
| D2 | user-code host | Oxide missing | TX1405, with a recovery line |
| D2 | user-code host | crash, exit or deadline | kill, diagnostic, previous revision kept, respawn on the next run |
| resolution | resolver child | stall | TX1810 within 30 s; the child is killed; the command fails |
| knowledge | `model` via the host | incomplete evidence | no record, diagnostic, no publication |
| store | session | corrupt record | deleted, miss, recomputed |
| store | session | I/O, permission, symlink | TX0004 |
| D5 | compiler | invalid program | diagnostics, no publication |
| D6 | session | any phase fails | staged outputs discarded; previous bytes and mtimes untouched |
| former CSS output | session (a private record under the generated root, one per config file: the outputs, with what each one's entry loaded by name, and what the entries a bundler serves load) | changed, linked, read by the revision, published or loaded by another config, written under the config file's present text, some entries built only, no record, or a project in no known repository or workspace | kept, and tried again by the next publication unless it changed; otherwise removed in the transaction that publishes its successor |
| D7 | session | failed proposal | the retained compiler resets; pure memos stay; the session is untouched |

## 10. Interface contracts

1. **`TailwindHost`** (types in `model`, implemented by `tailwind`). JSON-safe format-1 records; a deadline on every
   request; every response carries its read-set digest. Requests: `loadState` (a file entry with its theme projection;
   the reply names TX1257/TX1268 conflicts), `level1` and `level2` (each with its theme surface; `level2` with TX1407's
   namespace changes and `declared`, the utility names the project registers differently from Level 1; `level2` with
   `summary: false` replies with the summary's digests and reads alone, for a session that holds the summary), `themeValues`,
   `facts` (candidates, the bundles whose `getClassOrder` it returns, §4.6, and whether an unavailable class comes with
   its nearest ones, TX1202; candidate rules slice the committed sheet for used candidates or, for the rest, a query compiler of that call alone on the unchanged stylesheet, built with the current committed input and the call's candidates and then released; candidates of the committed input or the call that print into a shared node each get the whole node, keyframes resolve through the custom properties that whole sheet prints, an answer never depends on earlier calls, and the retained build compiler is never advanced or reset; matching authored rules and shared selector nodes are retained as printed (session reference F)), `build`, `buildExact` (a fresh compile of exactly the given candidates, the entry's
   `@source inline()` left out, for `tx package`; the retained compiler is untouched), `authoredCss` (a definitions-only compile, for no candidate, of the original stylesheet graph for the
   precompiled authored companion: the Tailwind package's stylesheets and the projection are definitions only, every
   `@theme` is `inline reference`, theme-variable reads take the foundation's values as fallbacks, and the reads of TX
   token variables come back for TX1601; library reference F), `scan`, `evidence`, `environment` (Tailwind and Oxide as the project
   resolves them, and the installed host packages, for `tx doctor`), `reset`, `dispose`. No Tailwind object crosses the
   boundary.
2. **`Knowledge` and `ClassFact`** (`model`): the only form in which Tailwind knowledge reaches the compiler, typegen and
   linker. Cells are typed, with one codec that writes the residual ABI's strings.
3. **`ModuleAnalysis`** (`frontend`): ordered writes with source ranges, independent of the parser.
4. **`EntryProgram`** (`compiler`): the input of the emitters and typegen.
5. **Session API and extension ports** (`@tailwind-x/core/session`, experimental): helpers (`createDevelopmentBuildSession`,
   `buildProjectOnce`, `cssRoutes`, `fileEvidence`, `formatDiagnostics`) and session methods (`start`, `apply`,
   `propose`, `evidence`, `candidates` — `TxCandidateQuery` across `validate`, `classify`, `order`, `facts`, `rules` —
   `catalogue`, `reachableCss`, `rejectedFiles`, `diagnose`, `current`, `css`, `transform`, `dispose`).
6. **Residual ABI:** §12.
7. **Store records:** generated codecs and validators, format 1.
8. **Package ABI** (`model/src/packages`, §13): the linked target is a routing index, one
   shard per module (`candidates` and `[key, class]` assignments: every class the module's residual carries, so a
   module that folds another module's style ships it) and the metadata, contracts, tokens and themes sidecars, each
   authenticated by the index's digests and optionally Ed25519-signed; bytes depend only on project-relative content
   and the package identity (I11). The precompiled target is the residual JS, the entry's foundation CSS and each
   module's additive CSS (TX1905), marked for the hosts, and the authored companion when the library wrote CSS of its
   own (`authoredCss`, its theme-variable reads given the library's values as fallbacks; a read of a TX token
   variable, directly or through a theme value, is TX1601 before anything is published). A consumer reads only what its
   imports select. Trust
   comes first: `allow-listed-packages` (the default), `allow-signed-packages`, or `adapter-only`, under which a
   package class may not use a utility the consumer's project registers itself (Level 2's `declared`; TX1606). The
   index is the package's commit point: `tx package` stages immutable, content-addressed shards and sidecars, then
   atomically replaces each linked index before reclaiming stale payloads. Caught rollback restores old referenced
   payloads before atomically restoring the old index, then reclaims newly unreachable payloads. The output directory
   has one publisher at a time, enforced by an exclusive lock. A failed lock release after a successful transaction
   reports TX1611 without denying the committed publication; recover the marker before publishing again. A host watches a linked package by its index alone
   (shards and sidecars stay revision inputs); a reader authenticates one generation, retrying the whole read at most
   twice on a payload failure, and persistent corruption fails closed.
   `tx package` writes every target the config's `package` names (`linked`, `precompiled`) from one revision in one
   transaction; `tx package --watch` repeats it on every change, its bytes those of a fresh `tx package` (I1, I11).

## 11. Invariants

| Id | Invariant |
|---|---|
| I1 | Incremental = one-shot, byte for byte, for every edit kind (text, class, token value/add/remove, `@theme`, `@utility`, plugin, package) and its undo, on both edges; Level 2 incremental = from scratch. |
| I2 | A store hit equals a bypass. Corruption is a miss; I/O errors are visible. |
| I3 | Key completeness: one changed byte of any input misses; the read set is a subset of the key; a code-version change misses. |
| I4 | TX owns no Tailwind facts: only `@tailwind-x/tailwind` imports `tailwindcss` or Oxide, and `model` holds no class-name tables. |
| I5 | One merge: one module, an import-graph test, the confluence test. |
| I6 | One class fact: constructed only in `model`; every class has exactly one key, on both edges. |
| I6′ | The stable-key rule: with tw-animate-css, `duration-*` is `transitionDuration` and `ease-*` is `transitionTimingFunction`; `[--card-gap:12px]` is `gap` with a `card` utility. |
| I7 | Computed-style truth: Chromium witnesses on both edges, in both orders. |
| I8 | Compiler ⇔ types, against the real facade with tsgo and TS 5.x, without stubs. Offered = accepted: an oracle that shares no code with TX finds an install's classes and variants (its registries, every word of its bundle, memory and theme and the runs of each one's parts, crossed with every root; the verdict is the CSS Tailwind prints, and a root that takes values apart in an unreviewed way is a finding), and over a matrix of stylesheets the types offer exactly those, each under the compiler's key. |
| I9 | Transactional commit: fault injection at every phase; a linked index is replaced after every other output. A post-commit publisher-lock release fault reports the committed outcome and separate recovery advice. |
| I10 | Containment: a plugin `while(true)`, a crash, a FIFO-stalled `@source`, a stalled store (a FIFO or other non-file where a record belongs: the store `lstat`s before it opens), a missing Tailwind or Oxide, NODE_PATH — each gives its diagnostic within the deadline and publishes nothing, proven by a real `tx build` per case. A filesystem whose `lstat` never returns is outside containment: the operating system's own I/O is not TX's to bound. |
| I11 | Determinism: two absolute roots give identical distributable bytes. |
| I12 | Proposal isolation: a proposal changes nothing in the session, the store or the project. |
| I13 | Residual-only production: the runtime stays within its byte budget (`runtime/src/__tests__/size_budget.test.ts`). |
| I14 | Editor cost: the types a checker creates per request stay within the recorded bound (`typegen/src/__tests__/editor_gate.test.ts`). |
| I15 | Honest timing: stage lines sum to at most the wall time. |
| I16 | Packed consumers: two tarballs on npm, pnpm and Bun. |

The test tiers and the two standing guards (the class universe and the promise ledger, `packages/testkit/src/obligations.ts`)
are in the [testing conventions](testing.md).

## 12. Residual ABI

What compiled modules contain, format 1 (`runtime/src/residual_types.ts`).

- **Static call sites.** A fully static `tx.props`, `tx.className` or `tx.compose` call is folded to a literal object, class
  string or self-contained residual value. A module with only static styles imports no TX runtime.
- **Dynamic composition** imports only `@tailwind-x/runtime/merge`. A residual style is `{ __txStyle: 1, bundles }`: its
  directly reachable classes and the merge-cell keys of each bundle, nothing else. A variable binding is
  `{ __txVariable: 1, name, value }`. A merge-cell key is the same string in every entry, so a precompiled package's
  residual styles merge with the application's by cell.
- **The runtime trusts its types.** The compiler generated every handle and binding, and the public types admit only
  generated values of one entry, so the runtime checks none of this; a value that is not a generated handle or binding
  adds nothing. Entry and Style Contract identity are decided at build time and never reach the runtime.
- **Recipes** import only `@tailwind-x/runtime/recipe`. The selector evaluates base, axis choices, compound conditions and
  caller overrides; combinations are never precomputed.
- **Themes and variables.** A variable binding carries its CSS custom property and value. Theme families and overrides
  become objects that produce attributes (`@tailwind-x/runtime/theme`).
- **Never at run time:** parsing Tailwind syntax, generating or inserting CSS, reading build manifests, resolving source
  paths. Manifests, digests, catalogues and dependency graphs are build data and never ship in production JavaScript.

## 13. Package ABI

The files `tx package` writes, format 1. The [library reference](../reference/packages.md) describes them for library
authors; this section is what a reader of the files relies on. An artifact with another ABI value is invalid and must be
rebuilt.

**A linked package** is an authenticated routing index plus independently hashed payloads. The index holds only the ABI
and format identity, the package's name and version, the module shard routes and digests, the static dependency edges
between modules, the sidecar routes and digests, its own digest and an optional signature. It holds no style, contract, token or theme.
The payloads are module shards (one per project-relative source module) and the contracts, tokens, themes and metadata
sidecars.

A consumer loads it in this order:

1. validate the index's shape and ABI;
2. verify the index digest and the trust policy;
3. select the requested modules: those the index's `exports` map lists for the names the entry's sources import, or every
   module for an import form that names no export ([selection](../reference/packages.md#g-selection-by-imported-names));
4. expand the authenticated static dependency closure;
5. select the sidecars that closure references;
6. enforce lexical and realpath containment;
7. verify every selected digest;
8. parse and link the selected payloads only.

The index and every sidecar load for each configured package; a shard loads only when it is selected. No host supplies or
overrides the selection.

**A precompiled package** is residual module JavaScript, foundation CSS, additive CSS per module and a routing index with
relative paths and digests. Only modules with dynamic styles import the runtime. It holds no build manifest, no source
path and nothing that identifies the machine that built it.
