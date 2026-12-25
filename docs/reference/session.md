# Session reference

> **Experimental.** A minor release may change this API, and the changelog names each change. Pin the exact version of
> `@tailwind-x/core` in a tool built on it. Applications do not need it: the [integrations](../guides/integrations.md) and
> the `tx` command are the stable interface.

`@tailwind-x/core/session` is the session API for tools: editors, visual editors, agents, preview tools and custom hosts. It
exports `createDevelopmentBuildSession`, `buildProjectOnce`, `cssRoutes`, `fileEvidence` and `formatDiagnostics`, and the
`Tx*` contract types; the exact export list is in [public-api.md §11](public-api.md#11-package-and-host-integration-surfaces).
This page states what those functions and types promise. The section IDs are stable: consumers and the code cite them
(A–H here, and §14 for the Vite host).

The architecture behind the session (processes, store, pipeline, failure) is in the
[architecture](../contributing/architecture.md) §3, §6, §7 and §9.

## A. The rule

```text
No output is published, and no host effect occurs, until one complete revision is
committed. A non-committing query (reachableCss, propose, evidence, candidates, catalogue) may
return a complete result bound to the committed revision it was computed from. Such a result
is never session state, and a host MUST NOT use it to change its authoritative CSS,
module, watch or HMR state; host effects derive only from committed transitions.
```

The rule has one clause for preview hosts:

```text
A preview host is not a host of the project. It is a separate server whose whole
state is a pure function of one settled `proposed` result, and it may serve that
result's `css` and `transform`. It holds no authoritative state, runs no watch or
HMR, writes nothing to the project or its stores, never calls `apply`, and is
replaced, not updated, when a new proposal settles.
```

`tailwindXFrame` (§14) builds a preview host for Vite and enforces the clause. A query result carries no snapshot, no
delta and no host effects, so it gives a host nothing to apply. `diagnose()` is a non-committing query too: the current
disk state's diagnostics for every entry that owns a rejected file, without committing. An entry owns a file when its
run reads it, in the committed revision or in that build of the disk, so a rejected new file is reported too.

## B. Evidence

### B1. Contract

```ts
interface TxDevelopmentBuildSession {
  /** The committed revision's evidence for one source file. */
  evidence(file: string): TxFileEvidence | null
}

/** The same query over any committed or proposed project snapshot. */
function fileEvidence(snapshot: TxProjectSnapshot, rootDirectory: string, file: string): TxFileEvidence | null

interface TxFileEvidence {
  readonly file: TxFileId                      // the file asked about
  readonly sourceDigest: TxDigest              // the bytes this evidence describes
  readonly entries: readonly string[]          // entries that compile it, code-point order
  readonly rows: readonly TxStyleEvidenceRow[]
  readonly ownedSpans: readonly SourceRange[]  // TX-owned regions of the file
  readonly dependencies: readonly TxFileId[]   // project modules its analysis read
}

interface TxStyleEvidenceRow {
  readonly entryId: string
  readonly declarationName: string | null
  readonly styleName: string | null
  readonly path: readonly string[]             // canonical variant path
  readonly key: string | null                  // the authoring key (`padding`); null for a verbatim class
  readonly mode: 'replace' | 'marker' | 'verbatim'
  readonly candidate: string                   // canonical candidate
  readonly cells: readonly string[]
  readonly source: TxSourceRef                 // the property assignment
  readonly value: TxSourceRef | null           // the exact literal of this row, else null
}

interface TxSourceRef {
  readonly file: TxFileId                      // where it was written
  readonly sourceDigest: TxDigest              // digest of that file's bytes
  readonly range: SourceRange                  // UTF-16 offsets, byte offsets, line/column
}
```

### B2. Semantics

- **One function.** `fileEvidence` is the only implementation. `session.evidence(file)` is
  `fileEvidence(current(), root, file)`; a proposed result's `evidence(file)` applies it to the proposed revision;
  `tx check --explain` reads its TX-style origins from it. It reads no file contents: every digest is that of the bytes
  the revision analyzed.
- **File identity.** `file` may be absolute or relative to the root. Every file in the result is the session's
  canonical absolute `TxFileId`, like watch plans, transforms and diagnostics.
- **`null`** when no entry of the revision compiles the file, and when an embedded frontend (Vue, Svelte, MDX, Astro)
  owns it: those frontends analyze virtual scripts, so their ranges are not coordinates of the file.
- **Rows are observations, not identities.** There is one row per lowered style entry, in compiler order per entry,
  entries in code-point order. Several rows may share a location. Rows have no stable address and no public
  authored-value identity; compiler-internal ids are not exposed.
- **Location, not edit authority.** `value` is set only when exactly one in-place string literal, or template literal
  without substitutions, belongs to the row (`padding: "p-4"`, or one element of `padding: ["p-4", "p-2"]`). It is
  `null` for a const, a token or variable reference, a computed value, or when the row cannot be tied to one literal. TX
  promises no rewrite semantics: a consumer that edits must first check `sourceDigest` against its buffer.
- **Digest-bound everywhere.** Every range carries the digest of the bytes of the file it indexes. A field spread from
  a style declared in another module is located in that module, with that module's digest.
- **Entries that share a file.** A file compiled by several entries yields the rows of each entry; `entries` lists them.
- **Scope.** The rows are those of the styles declared in the file; a row's `source` may lie in another module (a
  spread style). An identical observation is reported once. A style carried from a linked package was written in
  the package and yields no row.

### B3. Identifiers, literals and ranges

These are contract; a consumer may pin them by test.

- **`TxDigest`** is `sha256:` followed by the 64 lowercase hex digits of the SHA-256 of the bytes; text is hashed as
  UTF-8.
- **`TxRevision`** is opaque. Compare revisions for equality only.
- **In-place literal.** `value` is set only when the property's initializer itself, or one element of an array
  initializer, is a string literal or a template literal without substitutions. A parenthesized literal, or one under
  `as`, `satisfies`, `!` or any other wrapper, gives `value: null`.
- **Ranges.** A `SourceRange` starts at the node's first token, after leading trivia and comments, and ends at the
  node's end. `start` and `end` count UTF-16 code units; `startByte` and `endByte` count UTF-8 bytes; `line` and
  `column` are 1-based, with the column in UTF-16 code units and lines broken as TypeScript breaks them (LF, CR, CRLF,
  U+2028, U+2029).
- **Not contract.** An entry snapshot's `artifacts` promise nothing beyond their declared type (its CSS, candidates and
  diagnostics). A consumer that keys caches on its environment uses each entry's `inputGraph.policyDigest` and
  `resolvedStateDigest`; `resolvedStateDigest` changes with the Tailwind version.

## C. Proposals

A *proposal* is what `propose()` returns: what `apply` of a batch would commit, computed without committing.

### C1. Contract

```ts
interface TxProposalBatch {
  readonly changes: readonly { readonly kind: 'update'; readonly file: string; readonly source: string }[]
}

interface TxDevelopmentBuildSession {
  propose(batch: TxProposalBatch): Promise<TxProposal>
}

type TxProposal =
  | { readonly kind: 'unchanged'; readonly baseRevision: TxRevision }
  | { readonly kind: 'rejected'; readonly baseRevision: TxRevision
      readonly diagnostics: readonly TxDiagnosticData[] }
  | { readonly kind: 'stale'; readonly baseRevision: TxRevision
      readonly cause: 'overtaken' | 'input-moved' }
  | { readonly kind: 'proposed'; readonly baseRevision: TxRevision
      readonly revision: TxRevision
      readonly warnings: readonly TxDiagnosticData[]
      readonly routes: readonly TxCssRoute[]
      css(entryId: string): string
      transform(input: TxTransformRequest): TxTransformResult | null
      evidence(file: string): TxFileEvidence | null }
```

`baseRevision` is the committed revision the proposal was computed from.

### C2. Admission

A proposal admits a batch exactly as `apply` admits source writes, and then narrows it. Every role of a change's
canonical path is collected, under every path an entry knows the file by (a symbolic link to it included), and the
most restrictive wins: the path must exist, and each of its roles must be `source`
or a file-backed `css-entry`. A path that does not exist, a generated file, a TX-owned path, or a path with any other
role (`config`, `tailwind-dependency`, `resolver-metadata`, `package-manifest`; a plugin or tsconfig is never a `source` or `css-entry`) is
refused with a `TX0004` diagnostic and the proposal is `rejected`. A tokenless entry's state is loaded from its own CSS
entry, so Tailwind also reports that file as the entry's `tailwind-dependency`; within that entry the record counts as
its `css-entry`. A stylesheet that another entry `@import`s is read from disk and stays refused. A call that is not a
proposal batch (not an object, a change that is not an `update` with a string `file` and `source`), or a call on a
session that is not started or is disposed, throws `TX0001` synchronously.

### C3. Outcomes

- **`unchanged`**: the proposed revision is the committed revision.
- **`rejected`**: admission refused the batch, or the build failed. Every failing entry is built and reported, in entry
  order, as a one-shot build reports them. Locations refer to the caller's bytes; a consumer renders code frames from
  its own buffer and never through the disk-reading formatter.
- **`stale`**: nothing is exposed; re-issue the proposal. `cause` says why. `overtaken`: a later `propose` replaced it
  or `dispose` ended the session while it was queued, or a later `apply` or `propose` was accepted before it settled
  (C5). `input-moved`: an input C4 validates changed during the run. When both hold, `overtaken` wins.
- **`proposed`**: the complete revision `apply` of the same batch would commit. `warnings` are the warnings its entries
  carry, in entry order. `routes` are its entries' CSS routes, `cssRoutes` of the proposed revision (§14). `css`,
  `transform` and `evidence` answer over that revision, like the session's own queries. `transform` requires the
  request's source to be the bytes the proposed revision recorded for that file: the batch's bytes for a file in the
  batch, otherwise the bytes the run read from disk. Any other source throws `TX0001`. Like `session.transform`, it
  refuses live `tx` use in a project module no entry compiles.

### C4. Coherent inputs, validated before settlement

A proposal reads disk for everything it does not overlay. Before a `proposed` or `rejected` result is returned, it
checks that nothing the table lists changed during the run; any mismatch returns `stale`.

| Observation | Validation |
| --- | --- |
| Every source and CSS-entry file the run read from disk through the overlay | the run records the digest of each read; every recorded file is re-digested after the run, and a file read twice with different bytes is a mismatch |
| Configuration: config digest, policy digest, config file bytes | re-normalized and re-hashed after the run |
| Package selection: the project `package.json`, and for every configured package its index and `package.json` bytes | digested before and after the run |
| Entry membership: which entries the batch affects | computed before and after the run |
| Every input the affected entries' committed analysis read, except the overlaid files | digested before and after the run, whatever its outcome |
| Overlaid paths | each still exists and keeps its canonical identity |
| For every entry the proposal built: configured sources, routing, every module's bytes and import/export resolution (tsconfig `paths`, package `exports`) on a fresh resolution, the resolved states, and every recorded input's bytes | re-checked after the run, reading through the overlay |
| For every entry the proposal built: every read its state recorded through the end of its compile (`stateReads`: file bytes, a relative import's binding, listings, probes, and variables as the host was spawned with them, against the session's environment as a host spawned now is given it; what the child's own code writes, a `.env` loader's values, is no input), also those first made while a proposed class compiled | re-checked after the run against the disk, except overlaid paths; reads the host cannot report (its child replaced meanwhile) make the proposal `stale` |

An entry that failed has no recorded resolution, so the last row covers only entries that built: a failed entry's
sources are validated by the first row.

### C5. Queue

- At most one running and one queued proposal per session. A new `propose` replaces the queued one, which settles
  `stale`.
- `apply`, `diagnose`, `reachableCss` and `candidates` go ahead of a queued proposal that has not started; they wait
  for at most the one running proposal. A proposal is read-only, so this order cannot change what `apply` commits.
- A running proposal settles `stale` when a later `apply` or `propose` is accepted before it settles.
- A settled proposal holds only immutable output data: no Tailwind host, compiler, retained analysis, resolver cache
  or store handle.

### C6. Invariants

1. **Equal to `apply`.** A `proposed` result's revision, CSS, transforms and warnings equal what `apply` of the same
   batch commits. With no rejected file in the session, they equal a fresh one-shot build of the base tree with the
   batch written to disk, byte for byte, and a `rejected` result of a failed build carries that build's diagnostics.
   With a rejected file in the session, `apply` alone is what it equals. An admission refusal (C2) has no build to compare
   with.
2. **Session untouched.** `current()` (the same object), `rejectedFiles()`, the knowledge store and every byte, mtime
   and directory entry under the project are identical before and after.
3. **Coherent or stale.** An input C4 validates that changes between two pipeline phases yields `stale`, never a hybrid
   result.
4. **Bounded queue.** A flood of proposals delays a later `apply` by at most one running proposal; overtaken proposals
   settle `stale`.

### C7. Cost

A proposal rebuilds only affected entries and peeks the store (D). It is a debounced what-if query, not per-keystroke
diagnostics; no performance target is claimed. A settled `proposed` result closes over the whole proposed project
snapshot; it is released by dropping every reference to it.

## D. One engine

- **Overlay.** An admitted batch's bytes become one overlay of canonical file id → bytes, read under any name of the
  file (a symbolic link to it, or its target, reads the same bytes; a batch that names one file twice reads as its
  last update). A name it was read under that points at another file once the run ends settles the proposal `stale`
  (`input-moved`). `apply` writes the bytes
  first (a valid edit stays on disk even when compilation fails) and then reads through the overlay; `propose` reads
  through the same overlay without writing. Existence, listing, realpath and module resolution read disk: proposals
  change only the bytes of existing files.
- **Peek.** Only a committing run writes the knowledge store. Every non-committing query (`propose`, `diagnose`,
  `reachableCss`, `candidates`) reads it in peek mode: a hit returns bytes without touching recency, a malformed record
  is a miss left in place, and nothing is created or stored.

## E. Not provided

| Item | Reason |
| --- | --- |
| Create, delete and rename proposals | They need a virtual filesystem with realpath identity; the overlay extends when a consumer needs them. |
| Fix-its and structured edits | Safe rewriting belongs to the compiler, as compiler-produced text edits. |
| A one-shot `propose` | `buildProjectOnce` over a copy of the project answers it. |
| AbortSignal, `isCurrent()`, epochs | The queue rules and `stale` cover the races with less surface. |
| A `delta` or effects on a proposal | They are a host effect plan; no non-host consumer needs them. |
| Write, apply or revert of a proposal | It would publish a revision, fire host effects and race the editor. |

## F. Candidate and catalogue queries

```ts
interface TxDevelopmentBuildSession {
  candidates<K extends TxCandidateKind>(entryId: string, query: TxCandidateQuery<K>): Promise<TxCandidateAnswer<K>>
  catalogue(entryId: string): Promise<TxCatalogueAnswer>
}

type TxCandidateKind = keyof TxCandidateResults

interface TxCandidateQuery<K> {
  readonly kinds: readonly K[]             // non-empty subset of TxCandidateKind ('validate' | 'classify' | 'order' | 'facts' | 'rules')
  readonly candidates: readonly string[]
}

interface TxCandidateResults {
  readonly validate: CandidateValidation   // valid, canonical, emits, syntax; or the reason it is not
  readonly classify: CandidateClassification // css, authoring key, native properties, modifiers, omitted declarations
  readonly order: number | null            // stylesheet position; null when not emitted
  readonly facts: CandidateFacts | null    // certified merge facts; null when not emitted
  readonly rules: CandidateRules | null    // complete candidate-specific Tailwind rules; null when not emitted
}

interface CandidateFacts {
  readonly candidate: string
  readonly key: string                     // authoring key
  readonly cells: readonly string[]        // path-qualified residual ABI cells
  readonly flags: number                   // residual ABI class flags
}

interface CandidateRules {
  readonly candidate: string
  readonly css: string                     // Tailwind's emitted rules for this candidate, excluding shared root output
}

type OmissionReason = 'certified-default' | 'unread-custom-property'

interface OmittedDeclaration {
  readonly property: string                // CSS name, as in `css`; custom properties keep their `--` name
  readonly value: string
  readonly important: boolean
  readonly reason: OmissionReason
}

interface CandidateClassification {
  readonly candidate: string
  readonly css: string | null
  readonly key: string | null
  readonly properties: readonly string[]
  readonly modifiers: readonly string[]
  readonly omitted: readonly OmittedDeclaration[] // frozen; [] when css is null
}

interface TxCandidateAnswer<K> {
  readonly revision: TxRevision            // the committed revision it answered for
  readonly resolvedStateDigest: TxDigest   // that entry snapshot's
  readonly results: Readonly<{ [P in K]: readonly TxCandidateResults[P][] }> // one per requested kind, in candidate order
}

interface TxCatalogueAnswer {
  readonly revision: TxRevision
  readonly resolvedStateDigest: TxDigest
  readonly classes: readonly string[]   // the full emitted typegen catalogue, in stylesheet order
  readonly variants: readonly string[]  // every offered static variant segment
}
```

- **The committed state.** A query answers against the entry's resolved state in the committed revision when it runs,
  the state that includes the entry's theme projection.
- **Equal to a fresh load.** The answer equals that of a Tailwind host freshly loaded from the same resolved state, subject to the shared-node behavior of the call's printed sheet below.
- **Catalogue.** `catalogue` lists the emitting classes the generated types catalogue reads, including unused classes, and all static variant segments offered by that entry’s Tailwind state. It uses the same stylesheet ranking as `order`; typegen catalogue members with no CSS position (such as markers) retain their relative order after ranked classes. It does not enumerate arbitrary values or the entry's used-candidate artifact.
- **Merge facts.** `facts` uses the same knowledge and residual codec as the compiler. The key is the unqualified authoring key; cells are opaque, path-qualified strings, and flags are the compiler’s effective priority and stylesheet-wide narrowing certificate ([keys and merging](keys-and-merging.md#43-narrowing-and-certification) §4.3). They are independent of the other requested candidates. A candidate with no CSS, including a group/peer marker, returns `null`. Each returned fact and its cells array is frozen. The class tuple `[candidate, cells, flags]` is ready for `mergeAssignments` from `@tailwind-x/runtime/merge`; its enclosing assignment key must still distinguish variant paths and utilities according to the residual ABI.
- **Declaration provenance.** For an emitting candidate, `classify.omitted` lists the declarations the model already excluded while building its class fact, once each and in CSS order. `css` and `omitted` account for every declaration of the candidate's own CSS that TX's knowledge read. The only reasons are `certified-default` ([keys and merging](keys-and-merging.md#34-certified-defaults) §3.4) and `unread-custom-property` (§3.1 step 4 there). The field and its entries are frozen plain data; a candidate with no CSS returns `[]`.
- **Knowledge AST versus emitted CSS.** Candidate knowledge comes from Tailwind's `compileAstNodes` result. For `bg-red-500/50` and `ring-black/5`, that AST contains only the `in oklab` declaration on both supported edges. The real built sheet on Tailwind 4.0.0 has no `in srgb` fallback; Tailwind 4.3.5's later CSS serialization adds an unconditional `in srgb` fallback before the `@supports` `in oklab` refinement. Knowledge never reads that 4.3.5 fallback, so it is not an `omitted` declaration and `classify.omitted` remains `[]`. The `rules` query returns exactly what each edge emits: the refinement on 4.0.0 and both rules on 4.3.5.
- **Full candidate rules.** For a candidate that Tailwind's compile evidence says emits CSS, `rules` returns every printed rule node holding the candidate's class selector, with its original selectors, nesting, layer and other at-rule wrappers, keyframes and declarations in emission order. TX never subtracts authored output, filters declarations, or reconstructs CSS. A non-emitting candidate returns `null`.
- **Which sheet answers.** A candidate the committed build was given (`revision.candidates`) is sliced from the committed sheet itself; there is no new compile. The other emitting candidates of one `rules` call are sliced from that call's own query sheet. The child creates a query compiler for the call from the same unchanged stylesheet, compiler factory and load hooks as the retained build compiler, builds it with the current revision's committed input together with the call's candidates, prints and reads that sheet, and releases it; nothing is kept between calls except the text of the stylesheets the state's loads read. The sheet is therefore the committed sheet plus the call's candidates, including candidates Tailwind itself adds, such as `@source inline("…")` classes the scan list does not name, so an unused answer is the same as after authoring the candidate. TX reads no `@source` text and keeps no inline-candidate list. A candidate that Tailwind adds inside the committed build and that the scan list misses therefore slices to its committed bytes, shared nodes included. The retained compiler is never advanced or reset by a query. Each call pays one compile and one build of the committed input with its candidates, so a call costs what it asks, whatever the state was asked before; a repeated call builds again. Tailwind 4.0.0 has no `@source inline()`, so the inline case exists on 4.3.5 only.
- **Class-token identity.** A rule node belongs to a candidate when its selector holds the candidate as a class token under CSS tokenization: escapes are decoded (`.\70 -4` is `p-4`), and text inside attribute selectors, strings and comments is not a class token (`[data-code=".p-4"]` does not hold `.p-4`). The arguments of `:is()`, `:not()`, `:where()` and `:has()` are selectors and count. An authored rule with the same class is included as printed, whether Tailwind keeps it separate or coalesces it with a generated rule.
- **Keyframes.** A candidate's keyframes are the printed `@keyframes` named by the candidate's own `animation` or `animation-name` declarations, the only CSS properties that reference keyframes. The declaration values are resolved through `var()` against custom properties printed in the same sheet (the committed sheet, or for an unused candidate the call's query sheet), transitively and with token boundaries preserved. A `var()` takes the printed values of its property; its fallback is taken only when the property is not printed or one of its printed values is invalid on the current substitution chain. Cycles follow that chain, as a browser meets them on one element: a `var()` whose property is already on the chain closes a cycle, every property from that one on is invalid, and the `var()` that put it on the chain takes its fallback. Only the branch taken counts, so a fallback that is not taken is never followed. TX reads the printed sheet, not element inheritance: a direct self-reference (`--x: var(--x)`) is a cycle alone, while a property met again through another property on the same chain is a cycle and also stands for its own printed values that are not on the chain, as a parent element's value would. Thus an animation list extended through an alias under another selector (`:root{--anims: base-fade 1s; --base-anims: var(--anims)} .special{--anims: var(--base-anims), wiggle 1s}`, used as `animation: var(--anims)`) names both `base-fade` and `wiggle`. Identical resolved values count once. Because every printed alternative counts, a swap printed under one selector can add the other selector's keyframes (an extra block, never a missing one). A reference without an available value or fallback yields no keyframes. Names are compared by CSS token value, so the string `"wave"` and the identifier `wave` both name `@keyframes wave` and `@keyframes "wave"`. The names of an `animation` shorthand are read per its CSS grammar (CSS Animations Level 1, the `<single-animation>` rule), after `var()` is resolved: within each comma item a token belongs to the first subproperty that accepts it and is not yet filled (times, easing functions and keywords, iteration count, direction, fill mode, play state), and the identifier or string left over is the name. So `spin 1s linear infinite` names only `spin`, and `linear 1s linear` names `linear` once; `none` and the CSS-wide keywords name nothing. Every item of an `animation-name` list is a name. No other declaration's value takes part: a `content` string, any other custom property or any other text never attaches keyframes. Built-in animation utilities (`animate-spin`) and custom utilities are handled by this one rule.
- **Shared nodes.** Unused answers are sliced from the call's query sheet, which prints the current revision's committed candidates plus the call's candidates. When candidates print into one shared node, each of them gets that whole node, the same as used candidates. Rules are independent of the other requested candidates except through that one printed sheet, committed candidates plus the call's: the nodes they share in it, and the custom properties a candidate's keyframes resolve through (Keyframes above), which the committed candidates or the call's other candidates can print. With `@utility set-anim { --anim: zoom-a 1s; }` and `@utility use-anim { animation: var(--anim, fallback-b 1s); }`, `[use-anim, set-anim]` names `zoom-a` and `[use-anim]` alone names `fallback-b`; each equals a fresh load of its sheet. An answer never depends on earlier calls: the sheet holds the declarations of the committed candidates and of the call's candidates only. A candidate committed later reaches a shared node, and a candidate removed later leaves it at the next call. A candidate that prints its own nodes, which covers every real Tailwind utility, never gets another candidate's nodes, and parity with the committed sheet holds for every candidate whose printed nodes are not shared with another candidate and whose keyframes resolve through the same custom properties in both sheets.
- **Shared root output.** Root `@property` registrations, shared properties-layer defaults and theme variable output, and layer-order statements are not candidate rules and are excluded from `CandidateRules.css`. A layer containing a matching rule (including `@layer utilities`) is retained around its matching nodes; unrelated sibling rules are omitted. The entire matching rule, including its nested declarations and at-rules, is preserved.
- **Combined kinds.** Calling `candidates(entryId, { kinds, candidates })` with a non-empty `kinds` list answers every requested kind in one child round trip. Each `answer.results[kind]` matches calling `candidates(entryId, { kinds: [kind], candidates })` at the same revision, including shared-node behavior and history independence; when `rules` is included, the per-call query compiler is built at most once. An empty `kinds`, an unknown kind, or any query without a valid `kinds` array throws `TX0001` synchronously.
- **Per call, plain data.** The session retains no query answer or revision change, and the child retains no query compiler, query sheet or unused-candidate slice between calls (only its selector-class index, keyed by the exact committed CSS text it derives from, leaving every answer history-independent). The answer, its `results`, each per-kind array, `classes` or `variants` arrays, and each `CandidateRules` object are frozen.
- **Failure surface.** `rules` uses the same `TX0001` failure paths as other candidate queries for an unknown entry, a session that has not started or has been disposed, or a state change while the query is in flight.
- **Non-committing.** It is queued like `reachableCss` (C5), uses the already committed design system without creating or advancing a retained build compiler, and stores and writes nothing.
- **Errors.** An unknown entry, a session that is not started or is disposed, or a call that is not a candidate query
  throws `TX0001` synchronously.
- **Or refused.** When the entry's Tailwind state is no longer the committed one (a file the state read, such as a
  plugin, changed and no `apply` followed; the state is the committed one by everything the entry's state had read
  when its run ended, environment variables and a plugin's reads while classes compile included, and what a module it
  shares with another entry's state read for that state (one cached instance), never another entry's own stylesheet,
  plugin or variable; not by its catalogue, so a plugin edit that only changes arbitrary values counts;
  and the state that answers must have read those files as committed, so a save undone while the host loads the state
  again is refused too, and a relative import records which file it chose (the names tried before it, where the
  chosen one leads), so a link pointed elsewhere since, or an earlier name created since, is such a change; a read
  the answering state has not made yet is none: a module another entry's state imported first can carry a read, or a
  module it required, that a newly loaded state makes only once a class needs it), the call rejects with `TX0001` "the Tailwind state of entry … changed after the committed
  revision": never an answer from another state, and never a host failure. A state that no longer loads
  (a plugin saved mid-edit), or a host failure while answering once one of those reads changed (a data file saved
  mid-edit) or after the state that answered read one with other bytes (that save undone meanwhile), is the same
  refusal, with the failure as its `details.cause`; the committed revision stays. A host failure with every one of
  them unchanged is reported as it is, and so is one whose child the host replaced before that child's reads could be
  read (nothing then shows what it read); an answer whose child the host replaced before its reads could be read is
  refused (nothing vouches for it). After the `apply`, the new revision answers, and an entry the `apply` kept answers
  as before; an `apply` keeps an entry only while every read of its committed run still holds, so the next `apply`,
  whatever it names, rebuilds an entry whose link was pointed elsewhere. On a clean answer from a live child whose
  preflight SHA-256 check already verified a committed read that the child holds for the life of its state (`module`,
  non-user `stylesheet`, `manifest`, `env`) in the same call, that read is not hashed a second time after the answer:
  the child does not re-read it from disk during the call, so the answer stays exact for the committed revision and the
  next call refuses with `TX0001`. Committed reads that plugin code can read again from disk during a call (`file`,
  `directory`, `exists`, `link`), user stylesheets, and every failed call still run the post-answer check and refuse
  with `TX0001` if any moved mid-call.
- **Committed only.** A proposal holds no Tailwind host (C5), so a `proposed` result has no candidate or catalogue query.

## G. Revisions, transitions and host effects

- **One-shot publication.** `buildProjectOnce` writes each entry's CSS output (minified under `build.minify`) and the
  `.tx/` types in one output transaction: a failure in any phase, the types included, leaves every previous output's
  bytes and mtime, and rejects with its diagnostics. Over a config file it also removes the outputs that config wrote
  before and no entry writes now ([Former outputs](configuration.md#entry-fields)); a config given as an object has no file
  that names it between two runs, so its former outputs stay. A development session writes and removes no CSS file; it
  records what its entries load, so that no other config's build removes that.
- **Options.** `createDevelopmentBuildSession(options)` and `buildProjectOnce(options)` take `rootDirectory`, `config`
  (`{ kind: 'file', file }` or `{ kind: 'object', config }`), `entries` (every configured entry when absent),
  `sourceFiles` (per entry, files that replace its `include` patterns) and `cacheMode` (`read-write`, `read-only` as
  `tx check` uses, or `bypass` as `--no-cache` does); a one-shot build also takes `cssOverrides` (PostCSS's root).
  `rootDirectory` is the resolution root of `tailwindcss` and `@tailwindcss/oxide`; no lookup falls back to a
  tailwind-x package directory or the process's working directory.
- **Snapshots.** A `TxProjectSnapshot` is immutable: one content-derived revision, the committed entry snapshots, the
  watch plan (H), the generated artifacts with their digests and `ownedDirectories`, the directories only TX writes. A
  `TxEntrySnapshot` holds the entry's input graph, `resolvedStateDigest`, artifacts, generated files, linked packages
  (`package@version`, sorted) and digest. None of it is a production runtime artifact.
- **Transitions.** `start()` and `apply(batch)` return `unchanged` with the current snapshot, or `committed` with the
  previous revision, the new snapshot, a `TxOutputDelta` (entry additions and removals, input and resolved-state
  changes, candidate additions or a reset, CSS changes, transformed modules, link, type and dependency changes, the
  project's generated set) and `TxHostEffects` (CSS entries to replace, modules to invalidate, watch files and contexts
  to add and remove, and whether only a full reload reconciles the topology).
- **Derived between snapshots.** Effects compare two snapshots, so a host that failed to apply one revision reconciles
  the whole gap on its next cycle. A transformed module counts as changed whenever its residual changes, even when its
  source did not (a producer it folds changed).
- **A failed apply** keeps the committed revision; `rejectedFiles()` lists the files the rejection keeps out of it, and
  `diagnose()` reports them without committing.

## H. Watch plan

The committed watch plan is the union of the config file, the file-backed CSS entries, the finite source files,
Tailwind's stylesheet and module dependencies, resolver metadata (including tsconfig extends and package manifests),
each selected package's index, and normalized source-pattern contexts. Each resolver metadata observation retains its
lookup name and resolved physical path (the lookup name alone for an absent file). Both spellings enter the watch plan
and invalidate the same memoized answers; the names are captured once while recording the input, not resolved on events.
A context records its discovery root and static watch directory separately; include and exclude patterns use the discovery
root's coordinates, whether originally
absolute or relative. A literal Tailwind `@source` directory admits descendants, including files that do not exist
yet; literal files, globs and negations retain the provider's discovery coordinates. Hosts use the same membership
rules as discovery, including directory exclusions, and ignore unrelated events. Before a commit, configured CSS entries and include contexts are already planned. The live plan also
includes the last real attempt of each entry that has not been committed: its source and resolver inputs, loaded state
reads and source contexts, including evidence observed before a thrown failure. Returned revisions with blocking
diagnostics retain their inputs even when the caller never attempts a commit. Missing stylesheet and package paths
come from the failure itself. Each real entry attempt replaces its prior attempt evidence; a successful commit reconciles
that evidence with the committed inputs. Proposals, diagnostics and inspection do not change live attempt evidence.
A repair event alone can rebuild the entry; invalid out-of-root configured patterns are rejected by discovery and omitted
from the repair plan, which still includes the config and valid inputs. Unrelated config-import helpers are not watched. A linked package is planned by its index alone: `tx package` replaces the index after every shard and
sidecar (one output transaction, every index last), and the index holds each one's digest, so its event is the
package's commit and the revision it wakes reads one consistent package. Shards and sidecars stay revision inputs
(`package-manifest` records of the input graph); a host does not watch them. A configured package whose index is
missing fails with TX1602, which names the files whose creation would resolve it (`details.awaitedFiles`: the path
specifier's file, the file `txManifest` names, or every fallback; none for a package that is not installed). The
session's `watchPlan()` holds those files, before the first commit too, until that package loads, so the library's
first `tx package` wakes a host that watches the plan after a failed build: Vite, webpack, `tx check --watch` and
`tx package --watch`. The PostCSS adapter reports no plan from a failed run (postcss-loader drops its messages).
Generated artifacts are tracked separately
and never treated as sources. TX's own
writes inside the project (the generated root, the knowledge store) are never edits: a host may ignore events for
`generatedFiles` and under `ownedDirectories` (the store); the Vite plugin ignores every event under the generated
root.

## 14. Vite: live and Frames

`@tailwind-x/core/vite` serves from one of two sources behind one internal seam: the app's live development session, or one
frozen `proposed` result in a Frame. Request routing has one implementation, and one delivery plugin answers residual
runtime imports, entry CSS and linked packages' precompiled CSS for both. CSS requests are routed by
`cssRoutes(snapshot)`, one `TxCssRoute` (entry id, CSS entry file, linked packages) per entry in entry order; a
`proposed` result carries the same derivation as `routes`. A page that links a CSS file (`<link rel="stylesheet">`,
which Vite requests with `?direct` in dev) gets the same CSS as an import of it. The canonical configured file
identity decides both routes before classifying a request by extension. The live session or Frame indexes those identities
once; unrelated non-stylesheet requests do not wait for its revision barrier. Every configured entry must have a non-module
filename recognized by Vite’s CSS processing; unsupported filenames and CSS Modules filenames fail configuration with
TX0001 because the committed classes must remain global and unchanged. Any other query-bearing CSS request is Vite’s.

### Live

```ts
interface TxViteOptions {
  readonly config?: string | TxConfigInput  // default: 'tx.config.ts'
  readonly cacheMode?: 'read-write' | 'read-only' | 'bypass'
}
```

A string `config` is resolved relative to Vite’s root. Config data takes exactly the same normalization and validation path as the object config of `createDevelopmentBuildSession` (G), without evaluating a config file. A tool that serves an independent live session can choose a separate `typegen.output` and `cacheMode: 'bypass'` to avoid reading or writing the app’s knowledge store. Omitting `cacheMode` preserves the default read-write store. Vite owns the same watch, HMR and CSS routes for both config forms.

`tx()` returns the compiler (transform and invalidation) and the committed-CSS delivery. Editing a file-backed configuration
builds an isolated successor session; its routes, residuals, CSS and watch plan become active together only after a
successful commit. A rejected successor leaves the old commit active and adds its repair inputs to the watch plan.
Modules imported by the configuration are not watched. The session is created lazily,
by the first hook that runs. Vite owns module invalidation and full-reload delivery: TX returns the affected native
module nodes and sends no custom HMR protocol. An event under the generated root (`.tx/`, the types TX writes after
each commit) is never applied: it would rebuild an unchanged revision. HMR on or off, the compiler adds the session's watch plan to Vite's
watcher after each apply that commits a new revision or fails (a failed apply's plan can name a missing index it awaits): every planned file and context directory outside the Vite root (Vite watches its root itself) is added.
A context directory that holds the root is left to Vite: it adds only files inside the root (a file outside is TX0004),
and a file created outside the root in it is refused by the next build or start. A planned file whose directory does
not exist yet (a linked library's index before its first `tx package`) is also watched through the first missing
directory on its path: Vite's watcher follows a missing path only by its name in the nearest directory that exists, so
it would never see `dist/` appear around `dist/tx/app.txm`. A file that leaves the plan is unwatched unless Vite holds
it as a module or it lies in a directory the compiler added; a directory the compiler added (a context, a first missing
directory) is never unwatched, because the watcher unwatches a directory by ignoring everything under it. A
workspace-linked package's index outside the app thus produces the event that rebuilds its CSS, its first one too. With
Vite's HMR off (`server.hmr: false`), Vite calls no `hotUpdate`:
the compiler then applies each watcher event itself, in order, and invalidates the entry CSS and the modules whose
residual changed in every environment's module graph, so the next request (a reload) is served from the new revision;
an entry CSS request waits for the events applied so far. The session ends when Vite closes the bundle: a hook Vite
still calls in an environment it closed starts no new session (its next `buildStart` opens it again), and work in flight on the closed
session reports nothing. In dev the `.tx/` types render after each commit, never awaited by an HMR answer; when the
next file event is applied first, that render stops. Pending work resumes for the current commit after the queued
applies settle, including when an apply fails without committing. `vite build` renders them while
it bundles and writes the bundle after them: a failed render fails the build before anything is written. Before the
first commit in dev, the modules and the entry CSS that the failed revision compiles fail their requests with its
diagnostics (Vite's overlay), never served as written. A first build that throws before it has a revision (a linked
package's missing index, TX1602) fails each configured entry's CSS request with that error; its modules are served
as written, since TX cannot know which ones it compiles. The next file event that commits (an edit, the library's
first `tx package`) serves them.

### Frame

A Frame is the preview host of A, declared in Vite config:

```ts
interface TailwindXFrameInput {
  readonly proposal: Extract<TxProposal, { readonly kind: 'proposed' }>
  readonly batch: TxProposalBatch   // the batch given to propose(), absolute files
}
function tailwindXFrame(input: TailwindXFrameInput): {
  readonly tailwindXFrame: { readonly protocol: 1 }
  readonly plugins: Plugin[]
}

createServer({ root, configFile: appViteConfig, cacheDir: throwawayDirectory, ...tailwindXFrame({ proposal, batch }) })
```

- **Absent, not inert.** Every live plugin declares `apply: config => config.tailwindXFrame === undefined`, so under a
  Frame the app's live plugins never run and no session exists. Presence of the key alone counts.
- **No watch, no HMR.** The Frame's server plugin (`tailwind-x:frame:server`, `enforce: 'post'`) sets
  `server.watch = null` and `server.hmr = false` in place in its `config` hook and asserts both in `configResolved`.
- **Load-time transform.** The Frame transforms a source request at `load` (`order: 'pre'`): the batch's bytes for a
  file in the batch, otherwise the disk's, through `proposal.transform`, as code and source map. A batch file TX does
  not transform is served its batch bytes. The app's plugin order cannot change what a Frame serves.
- **CSS.** Entry CSS requests are routed by `proposal.routes` and answered with `proposal.css(entry)`.
- **Errors** are rendered from the batch's bytes for a file in the batch, never from the disk.

Each refusal is `TX0001`:

| When | Refused |
| --- | --- |
| `tailwindXFrame()` | a result that is not `proposed`; a batch that is not one of updates with absolute files |
| `configResolved` | a command other than `serve`; `server.watch` not `null` or `server.hmr` not `false`; no `cacheDir`, or Vite's default; any other plugin named `tailwind-x:`; more than one Frame |
| a request | `?raw`, `?url` or `?inline` of a file in the batch; `?url` of a CSS entry |
| `proposal.transform` | a file outside the batch whose disk bytes moved after the run: the Frame is outdated; replace it |

The consumer uses the same tailwind-x version as the app, creates the Frame in the process that holds the proposal,
gives it a throwaway `cacheDir`, and replaces the server for each new proposal. Known limits:
- a batch that adds a bare import of a dependency Vite has not pre-bundled can trigger a re-optimization that a server
  without HMR cannot recover from;
- a plugin with its own `order: 'pre'` load listed before the Frame preempts it;
- a host that requests modules only through `transformRequest`, with no browser, turns off dependency discovery
  (`optimizeDeps: { noDiscovery: true }`): with it on, Vite's `close()` may not return after such requests;
- with `watch: null` Vite caches no transform, so every request runs the Frame's load again, which is pure.
